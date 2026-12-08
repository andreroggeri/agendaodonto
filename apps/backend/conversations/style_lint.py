import re

_MAX_CHARS = 600
_MAX_LINES = 5
# A trailing underscore closes emphasis around the link, so it is not part of the URL.
_URL = re.compile(r"(?:https?://|www\.)[^\s<>()\[\]{}*`]*[^\s<>()\[\]{}*`_]", re.IGNORECASE)

_RULES = (
    (
        re.compile(
            r"\*\*|__|`|\*[^*\n]+\*|(?<!\w)_[^_\n]+_(?!\w)|^\s*(?:#{1,6}|>)\s|\[[^\]\n]+\]\([^)\n]+\)", re.MULTILINE
        ),
        "Remova a formatação Markdown.",
    ),
    (re.compile(r"^\s*(?:[-*+•▪◦]|\d+[.)])\s", re.MULTILINE), "Escreva sem listas."),
    (re.compile("—"), "Remova os travessões."),
    (
        re.compile(r"\[[^\]\n]+\]|\{[^}\n]+\}|<[^>\n]+>|\bX{3,}\b", re.IGNORECASE),
        "Preencha ou remova os campos marcados.",
    ),
    (
        re.compile(
            r"\b(?:prezad[oa] paciente|espero que esta mensagem [^.!?\n]{0,40}bem|"
            r"como posso ajud[aá]-l[oa] hoje|obrigad[oa] por entrar em contato|"
            r"agradecemos (?:o|seu) contato|estamos à disposição para auxili[aá]-l[oa])\b",
            re.IGNORECASE,
        ),
        "Evite frases automáticas e escreva como em uma conversa de WhatsApp.",
    ),
)


def lint_draft(text: str) -> list[str]:
    """Return the style violations to report on a draft's retry."""
    # Underscores in a plain link are not formatting. A word placeholder keeps line context for the list rule.
    without_urls = _URL.sub("link", text)
    violations = [message for pattern, message in _RULES if pattern.search(without_urls)]
    if len(text) > _MAX_CHARS or sum(bool(line.strip()) for line in text.splitlines()) > _MAX_LINES:
        violations.append(f"Use até {_MAX_CHARS} caracteres e {_MAX_LINES} linhas de texto.")
    return violations


def normalized_edit_distance(draft: str, final: str) -> float:
    """Levenshtein distance divided by the longer message length."""
    if draft == final:
        return 0.0

    if len(draft) < len(final):
        draft, final = final, draft

    previous_row = list(range(len(final) + 1))
    for draft_index, draft_char in enumerate(draft, start=1):
        row = [draft_index]
        for final_index, final_char in enumerate(final, start=1):
            row.append(
                min(
                    previous_row[final_index] + 1,
                    row[final_index - 1] + 1,
                    previous_row[final_index - 1] + (draft_char != final_char),
                )
            )
        previous_row = row
    return previous_row[-1] / len(draft)
