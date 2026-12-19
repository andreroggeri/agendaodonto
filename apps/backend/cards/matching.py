"""Find the Patient an Insurance card belongs to. Plain rules, no model.

1. Patients with the card number (digits only): one is the Patient, several are a tie.
2. Patients on the chat's phone whose first and last names match the card's, ignoring case and
   accents: one is the Patient; several are broken by birth date, otherwise a tie.
3. Otherwise a new Patient is suggested.
"""

import unicodedata
from dataclasses import dataclass, field
from datetime import date

from django.db.models import F, Func, Value

from patients.models import Patient

from .models import CardRead


@dataclass(frozen=True)
class MatchResult:
    kind: CardRead.MatchKind
    patient: Patient | None = None
    candidates: tuple[Patient, ...] = field(default=())


def match_patient(card_number: str, beneficiary_name: str, birth_date: date | None, phone: str) -> MatchResult:
    """phone is the chat's phone in Patient.phone's format (see conversations.models.resolve_phone)."""
    if digits := only_digits(card_number):
        by_number = list(
            Patient.objects.annotate(
                card_digits=Func(F("card_number"), Value(r"\D"), Value(""), Value("g"), function="REGEXP_REPLACE")
            ).filter(card_digits=digits)
        )
        if result := _pick(CardRead.MatchKind.CARD_NUMBER, by_number):
            return result

    card_name = name_key(beneficiary_name)
    if phone and card_name:
        same_name = [p for p in Patient.objects.filter(phone=phone) if name_key(p.name) == card_name]
        if len(same_name) > 1 and birth_date:
            born_that_day = [p for p in same_name if p.birth_date == birth_date]
            same_name = born_that_day or same_name
        if result := _pick(CardRead.MatchKind.NAME, same_name):
            return result

    return MatchResult(kind=CardRead.MatchKind.NEW)


def only_digits(value: str) -> str:
    return "".join(ch for ch in value if ch.isdigit())


def name_key(name: str) -> tuple[str, str] | None:
    """(first, last), lowercased and without accents. Middle names are ignored. None for one word."""
    decomposed = unicodedata.normalize("NFKD", name.casefold())
    words = "".join(ch for ch in decomposed if not unicodedata.combining(ch)).split()
    return (words[0], words[-1]) if len(words) >= 2 else None


def _pick(kind: CardRead.MatchKind, patients: list[Patient]) -> MatchResult | None:
    if len(patients) == 1:
        return MatchResult(kind=kind, patient=patients[0])
    if patients:
        return MatchResult(kind=CardRead.MatchKind.TIE, candidates=tuple(patients))
    return None
