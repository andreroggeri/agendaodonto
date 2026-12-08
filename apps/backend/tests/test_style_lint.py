import pytest

from conversations.style_lint import lint_draft, normalized_edit_distance


@pytest.mark.parametrize(
    ("draft", "violation"),
    [
        ("**Oi!**", "Markdown"),
        ("__Oi!__", "Markdown"),
        ("*Oi!*", "Markdown"),
        ("_Oi!_", "Markdown"),
        ("`Oi!`", "Markdown"),
        ("# Boa tarde", "Markdown"),
        ("Veja [o mapa](https://example.com).", "Markdown"),
        ("**Oi!** https://example.com/como__chegar", "Markdown"),
        ("Mapa: _https://example.com/como_chegar_", "Markdown"),
        ("Mapa: https://example.com\n- De manhã", "sem listas"),
        ("Oi!\n  - De manhã", "sem listas"),
        ("Oi!\n1. De manhã", "sem listas"),
        ("Oi!\n2) À tarde", "sem listas"),
        ("• De manhã", "sem listas"),
        ("Oi — tudo bem?", "travessões"),
        ("Oi, [nome]!", "campos marcados"),
        ("Oi, {nome}!", "campos marcados"),
        ("Oi, <nome>!", "campos marcados"),
        ("Oi, XXX!", "campos marcados"),
        ("PREZADA PACIENTE, boa tarde!", "frases automáticas"),
        ("Obrigada por entrar em contato!", "frases automáticas"),
        ("Espero que esta mensagem a encontre bem!", "frases automáticas"),
        ("a" * 601, "600 caracteres"),
        ("\n".join(["Oi!"] * 6), "5 linhas"),
    ],
)
def test_lint_reports_disallowed_style(draft: str, violation: str) -> None:
    assert any(violation in message for message in lint_draft(draft))


@pytest.mark.parametrize(
    "draft",
    [
        "Oi, Bia! Pode ser às 14h30 no dia 23/12? 😊",
        "O endereço é https://example.com/como_chegar_agora. <3",
        "O endereço é https://example.com/como__chegar_agora.",
        "Mapa: www.example.com/_rota_ ok",
        "https://example.com/como_chegar - mapa da clínica",
        "Oi! " + ("a" * 596),
        "Oi!\n\nTudo bem?\nPosso sexta.\n\nÀs 14h.\nCombinado?",
    ],
)
def test_lint_accepts_plain_whatsapp_text_within_limits(draft: str) -> None:
    assert lint_draft(draft) == []


def test_lint_reports_multiple_violations_in_a_stable_order() -> None:
    draft = "Oi — [nome]!\n1. De manhã"
    assert lint_draft(draft) == [
        "Escreva sem listas.",
        "Remova os travessões.",
        "Preencha ou remova os campos marcados.",
    ]


@pytest.mark.parametrize(
    ("draft", "final", "expected"),
    [
        ("", "", 0.0),
        ("Oi!", "Oi!", 0.0),
        ("Tchau", "", 1.0),
        ("Olá", "Ola", 1 / 3),
        ("Olá", "Olá!", 1 / 4),
        ("Olá!", "Olá", 1 / 4),
        ("Hoje", "Amanhã", 1.0),
    ],
)
def test_normalized_edit_distance(draft: str, final: str, expected: float) -> None:
    assert normalized_edit_distance(draft, final) == pytest.approx(expected)
