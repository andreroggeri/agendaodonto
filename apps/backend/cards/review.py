"""The Dentist's review of a pending card read: Salvar writes it to the matched Patient, Ignorar dismisses it.

Picking another Patient, creating a new one and editing the read values come later (#208).
"""

from django.db import transaction
from django.shortcuts import get_object_or_404

from patients.models import Patient

from .models import CardRead

OTHER_PLAN = "outra"


class ReviewRefused(Exception):
    """The read can't be saved or ignored as it is. `detail` is pt-BR, shown to the Dentist."""

    def __init__(self, code: str, detail: str, *, conflict: bool = False) -> None:
        super().__init__(detail)
        self.code = code
        self.detail = detail
        self.conflict = conflict


def _not_pending() -> ReviewRefused:
    return ReviewRefused("not_pending", "Esta carteirinha já foi revisada.", conflict=True)


def save_refusal(read: CardRead) -> ReviewRefused | None:
    """Why Salvar is not allowed for this read, or None when it is."""
    if read.status != CardRead.Status.PENDING:
        return _not_pending()
    single = read.match_kind in (CardRead.MatchKind.CARD_NUMBER, CardRead.MatchKind.NAME)
    if not single or read.patient_id is None:
        if read.match_kind == CardRead.MatchKind.TIE:
            return ReviewRefused("no_single_patient", "Mais de um paciente encontrado. Escolha o paciente.")
        return ReviewRefused("no_single_patient", "Nenhum paciente encontrado para esta carteirinha.")
    if read.plan_name == OTHER_PLAN or read.dental_plan_id is None:
        return ReviewRefused("unknown_plan", "Convênio não cadastrado.")
    return None


@transaction.atomic
def save_to_patient(read_id: int) -> CardRead:
    """Set the matched Patient's Dental plan, card number and birth date from the read, and mark it saved.

    Empty read values never overwrite the Patient's. The Patient's name and sex are never changed.
    """
    read = get_object_or_404(CardRead.objects.select_for_update(), pk=read_id)
    if (refusal := save_refusal(read)) is not None:
        raise refusal
    patient = Patient.objects.select_for_update().get(pk=read.patient_id)
    patient.dental_plan_id = read.dental_plan_id
    fields = ["dental_plan"]
    if read.card_number:
        patient.card_number = read.card_number
        fields.append("card_number")
    if read.birth_date is not None:
        patient.birth_date = read.birth_date
        fields.append("birth_date")
    patient.save(update_fields=fields)
    read.status = CardRead.Status.SAVED
    read.save(update_fields=["status", "updated_at"])
    return read


@transaction.atomic
def ignore(read_id: int) -> CardRead:
    read = get_object_or_404(CardRead.objects.select_for_update(), pk=read_id)
    if read.status != CardRead.Status.PENDING:
        raise _not_pending()
    read.status = CardRead.Status.IGNORED
    read.save(update_fields=["status", "updated_at"])
    return read
