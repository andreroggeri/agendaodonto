"""The Dentist's review of a pending card read: Salvar writes it to a Patient, Ignorar dismisses it.

Salvar goes to the matched Patient, to a Patient she picks, or to a new Patient made from the card.
The Dentist may edit the Dental plan, card number and birth date first; edits are checked like the
Patient form.
"""

import re
from typing import Any, cast

from django.db import transaction
from django.shortcuts import get_object_or_404

from patients.models import Patient
from patients.serializers import PatientSerializer

from .models import CardRead
from .reading import OTHER_PLAN

SINGLE_MATCHES = (CardRead.MatchKind.CARD_NUMBER, CardRead.MatchKind.NAME)


class ReviewRefused(Exception):
    """The read can't be saved or ignored as it is. `detail` is pt-BR, shown to the Dentist."""

    def __init__(self, code: str, detail: str, *, conflict: bool = False) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.conflict = conflict


def _not_pending() -> ReviewRefused:
    return ReviewRefused("not_pending", "Esta carteirinha já foi revisada.", conflict=True)


def save_refusal(read: CardRead, *, plan_picked: bool = False) -> ReviewRefused | None:
    """Why Salvar is not allowed as the review card offers it, or None when it is.

    For a new Patient the card always sends the sex, so a new Patient is savable here. The plan is
    checked first: picking a Patient doesn't help when the plan is unknown.
    """
    if read.status != CardRead.Status.PENDING:
        return _not_pending()
    if (refusal := _plan_refusal(read, plan_picked=plan_picked)) is not None:
        return refusal
    if read.match_kind == CardRead.MatchKind.TIE:
        return ReviewRefused("no_single_patient", "Escolha o paciente.")
    if read.match_kind == CardRead.MatchKind.NEW:
        if not read.beneficiary_name.strip():
            return ReviewRefused("no_single_patient", "Nome não lido na carteirinha. Escolha o paciente.")
    elif read.match_kind not in SINGLE_MATCHES or read.patient_id is None:
        return ReviewRefused("no_single_patient", "Nenhum paciente encontrado para esta carteirinha.")
    return None


def _plan_refusal(read: CardRead, *, plan_picked: bool = False) -> ReviewRefused | None:
    """A plan read as "outra" has no Dental plan until the Dentist picks one (values.dental_plan_id).

    That holds even when a Dental plan is literally named "outra": the reader's sentinel is never a plan.
    """
    if read.dental_plan_id is None or (read.plan_name == OTHER_PLAN and not plan_picked):
        return ReviewRefused("unknown_plan", "Convênio não cadastrado.")
    return None


def card_key(value: str) -> str:
    """A card number without formatting: letters and digits only, any case."""
    return re.sub(r"[\W_]", "", value).casefold()


def matches_patient(read: CardRead, patient: Patient) -> bool:
    """The Patient already has this read's Dental plan, card number and birth date, none of them empty.

    An empty read value never counts as a match, so its warning still reaches the Dentist.
    """
    return (
        read.dental_plan_id is not None
        and read.plan_name != OTHER_PLAN
        and bool(card_key(read.card_number))
        and read.birth_date is not None
        and patient.dental_plan_id == read.dental_plan_id
        and card_key(patient.card_number) == card_key(read.card_number)
        and patient.birth_date == read.birth_date
    )


EDITABLE = {"dental_plan_id": "dental_plan", "card_number": "card_number", "birth_date": "birth_date"}


def _apply_edits(read: CardRead, values: dict[str, Any]) -> list[str]:
    """Put the Dentist's edits on the read, checked like the Patient form. Returns the changed fields."""
    data = {EDITABLE[key]: value for key, value in values.items() if key in EDITABLE}
    serializer = PatientSerializer(data=data, partial=True)
    if not serializer.is_valid():
        raise ReviewRefused("invalid_values", _first_error(serializer.errors))
    edited = cast(dict[str, Any], serializer.validated_data)
    for field, value in edited.items():
        setattr(read, field, value)
    return list(edited)


def _first_error(errors: Any) -> str:
    field, messages = next(iter(errors.items()))
    label = {
        "name": "Nome",
        "phone": "Telefone",
        "birth_date": "Nascimento",
        "dental_plan": "Convênio",
        "card_number": "Carteirinha",
    }.get(field, field)
    return f"{label}: {messages[0]}"


@transaction.atomic
def save_to_patient(
    read_id: int,
    *,
    patient_id: int | None = None,
    new_patient_sex: str | None = None,
    values: dict[str, Any] | None = None,
) -> CardRead:
    """Write the read to a Patient and mark it saved.

    patient_id picks any existing Patient. new_patient_sex creates the Patient from the card and the
    chat's phone. With neither, the matched Patient is used. values (dental_plan_id, card_number,
    birth_date) replace what was read, and are kept on the read. An existing Patient gets the Dental
    plan, card number and birth date; empty values never overwrite, and the name and sex never change.
    """
    read = get_object_or_404(CardRead.objects.select_for_update(), pk=read_id)
    if read.status != CardRead.Status.PENDING:
        raise _not_pending()
    edited = _apply_edits(read, values) if values else []
    plan_picked = "dental_plan" in edited
    if (refusal := _plan_refusal(read, plan_picked=plan_picked)) is not None:
        raise refusal
    if new_patient_sex is None and patient_id is None:
        if (refusal := save_refusal(read, plan_picked=plan_picked)) is not None:
            raise refusal  # same reason save_blocked_reason shows, e.g. a NEW read with no name
        if read.match_kind == CardRead.MatchKind.NEW:
            raise ReviewRefused("sex_required", "Escolha o sexo do novo paciente.")
        patient_id = read.patient_id

    if new_patient_sex is not None:
        patient = _create_patient(read, new_patient_sex)
    else:
        patient = Patient.objects.select_for_update().filter(pk=patient_id).first()
        if patient is None:
            raise ReviewRefused("unknown_patient", "Paciente não encontrado.")
        _apply_card(read, patient)

    read.patient = patient
    read.status = CardRead.Status.SAVED
    read.save(update_fields=["patient", "status", *edited, "updated_at"])
    return read


def _apply_card(read: CardRead, patient: Patient) -> None:
    patient.dental_plan_id = read.dental_plan_id
    fields = ["dental_plan"]
    if read.card_number:
        patient.card_number = read.card_number
        fields.append("card_number")
    if read.birth_date is not None:
        patient.birth_date = read.birth_date
        fields.append("birth_date")
    patient.save(update_fields=fields)


def _create_patient(read: CardRead, sex: str) -> Patient:
    """A Patient from the card, checked by the same rules as the Patients page."""
    data = {
        "name": read.beneficiary_name.strip(),
        "phone": read.message.conversation.phone,
        "sex": sex,
        "dental_plan": read.dental_plan_id,
        "card_number": read.card_number,
        "birth_date": read.birth_date,
    }
    serializer = PatientSerializer(data=data)
    if not serializer.is_valid():
        raise ReviewRefused("invalid_patient", f"Não foi possível criar o paciente. {_first_error(serializer.errors)}")
    return serializer.save()


@transaction.atomic
def ignore(read_id: int) -> CardRead:
    read = get_object_or_404(CardRead.objects.select_for_update(), pk=read_id)
    if read.status != CardRead.Status.PENDING:
        raise _not_pending()
    read.status = CardRead.Status.IGNORED
    read.save(update_fields=["status", "updated_at"])
    return read
