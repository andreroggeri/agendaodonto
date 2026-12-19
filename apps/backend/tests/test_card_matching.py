"""Matching a read Insurance card to a Patient, and the CardRead model. Invented data only."""

from datetime import UTC, date, datetime

import pytest
from django.db import IntegrityError

from cards.matching import match_patient
from cards.models import CardRead
from conversations.models import ChatMessage, Conversation
from patients.models import Patient

pytestmark = pytest.mark.django_db

CHAT = "+5511987650000"
OTHER = "+5511912340000"
TIE, NEW = CardRead.MatchKind.TIE, CardRead.MatchKind.NEW
BY_NUMBER, BY_NAME = CardRead.MatchKind.CARD_NUMBER, CardRead.MatchKind.NAME


def patient(name, phone=CHAT, card_number="", birth_date=None):
    return {"name": name, "phone": phone, "card_number": card_number, "birth_date": birth_date}


@pytest.mark.parametrize(
    ("patients", "card", "kind", "expected"),
    [
        pytest.param(
            [patient("Lívia Tavora", phone=OTHER, card_number="0012.3456.7890")],
            ("001234567890", "Nome Diferente", None),
            BY_NUMBER,
            ["Lívia Tavora"],
            id="card number hit, punctuation and other phone ignored",
        ),
        pytest.param(
            [patient("Rui Quental", card_number="555 666 777"), patient("Iara Quental", card_number="555666777")],
            ("555-666-777", "Rui Quental", None),
            TIE,
            ["Iara Quental", "Rui Quental"],
            id="card number shared by two is a tie",
        ),
        pytest.param(
            [patient("Otávio Brandel"), patient("Marta Brandel"), patient("Caio Brandel")],
            ("", "Marta Brandel", None),
            BY_NAME,
            ["Marta Brandel"],
            id="shared family phone, different names",
        ),
        pytest.param(
            [patient("JOÃO ESTÊVÃO")],
            ("", "joao estevao", None),
            BY_NAME,
            ["JOÃO ESTÊVÃO"],
            id="accent and case differences",
        ),
        pytest.param(
            [patient("Helena Varga")],
            ("", "Helena Cristina dos Santos Varga", None),
            BY_NAME,
            ["Helena Varga"],
            id="middle names on the card",
        ),
        pytest.param(
            [patient("Helena Cristina Varga")],
            ("", "Helena Varga", None),
            BY_NAME,
            ["Helena Cristina Varga"],
            id="middle names on the Patient",
        ),
        pytest.param(
            [patient("Helena Varga")],
            ("", "Helena Vargas", None),
            NEW,
            [],
            id="last name differs",
        ),
        pytest.param(
            [patient("Helena Varga", phone=OTHER)],
            ("", "Helena Varga", None),
            NEW,
            [],
            id="same name on another phone",
        ),
        pytest.param(
            [patient("Tito Albuquerque"), patient("Tito Ramos Albuquerque")],
            ("", "Tito Albuquerque", None),
            TIE,
            ["Tito Albuquerque", "Tito Ramos Albuquerque"],
            id="two name matches without birth date is a tie",
        ),
        pytest.param(
            [
                patient("Tito Albuquerque", birth_date=date(1960, 3, 1)),
                patient("Tito Albuquerque", birth_date=date(1990, 7, 9)),
            ],
            ("", "Tito Albuquerque", date(1990, 7, 9)),
            BY_NAME,
            ["Tito Albuquerque 1990-07-09"],
            id="birth date breaks the tie",
        ),
        pytest.param(
            [patient("Tito Albuquerque", birth_date=date(1960, 3, 1)), patient("Tito Albuquerque")],
            ("", "Tito Albuquerque", date(2001, 1, 1)),
            TIE,
            ["Tito Albuquerque", "Tito Albuquerque 1960-03-01"],
            id="birth date matching none stays a tie",
        ),
        pytest.param(
            [patient("Nina Corso", card_number="999888777")],
            ("111222333", "Nina Corso", None),
            BY_NAME,
            ["Nina Corso"],
            id="unknown card number falls back to name",
        ),
        pytest.param(
            [patient("Nina"), patient("Nina Corso")],
            ("", "Nina", None),
            NEW,
            [],
            id="one-word card name never matches",
        ),
        pytest.param(
            [patient("Nina Corso", card_number="")],
            ("", "Beto Lins", None),
            NEW,
            [],
            id="new Patient",
        ),
    ],
)
def test_match_patient(patients, card, kind, expected):
    for fields in patients:
        Patient.objects.create(sex="F", **fields)
    card_number, name, birth_date = card

    result = match_patient(card_number, name, birth_date, CHAT)

    assert result.kind == kind
    found = [result.patient] if result.patient else list(result.candidates)
    assert sorted(label(p) for p in found) == expected


def label(p):
    return f"{p.name} {p.birth_date}" if p.birth_date else p.name


def test_no_phone_skips_name_rule():
    Patient.objects.create(name="Lia Mota", phone="", sex="F")

    assert match_patient("", "Lia Mota", None, "").kind == NEW


def make_card_read(**fields):
    conversation = Conversation.objects.create(remote_jid="5511987650000@s.whatsapp.net", phone=CHAT)
    message = ChatMessage.objects.create(
        conversation=conversation,
        external_id="img-1",
        from_me=False,
        type="imageMessage",
        source=ChatMessage.Source.LIVE,
        timestamp=datetime(2026, 12, 1, 12, tzinfo=UTC),
    )
    return CardRead.objects.create(message=message, **fields)


class TestCardRead:
    def test_defaults_and_tie_candidates(self):
        first = Patient.objects.create(name="Rui Quental", phone=CHAT, sex="M")
        second = Patient.objects.create(name="Iara Quental", phone=CHAT, sex="F")

        card_read = make_card_read(match_kind=TIE, photo_key="cards/img-1")
        card_read.candidates.set([first, second])

        assert card_read.status == CardRead.Status.PENDING
        assert set(card_read.candidates.all()) == {first, second}
        assert list(CardRead.objects.filter(candidates=first)) == [card_read]

    def test_one_card_read_per_message(self):
        card_read = make_card_read()

        with pytest.raises(IntegrityError):
            CardRead.objects.create(message=card_read.message)

    def test_admin_list_and_change_pages(self, client, as_dentist):
        card_read = make_card_read(card_number="001234567890", photo_key="cards/img-1")

        assert client.get("/admin/cards/cardread/", headers=as_dentist).status_code == 200
        response = client.get(f"/admin/cards/cardread/{card_read.pk}/change/", headers=as_dentist)
        assert response.status_code == 200
        assert b"cards/img-1" in response.content

    def test_admin_cannot_add_card_reads(self, client, as_dentist):
        assert client.get("/admin/cards/cardread/add/", headers=as_dentist).status_code == 403
