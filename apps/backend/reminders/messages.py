from datetime import datetime
from zoneinfo import ZoneInfo

PRACTICE_TIMEZONE = ZoneInfo("America/Sao_Paulo")
PLACEHOLDERS = ("{nome}", "{data}", "{hora}")


def render_message(text: str, patient_name: str, start: datetime) -> str:
    """Fill {nome}, {data} (28/11/2026) and {hora} (14:30), in São Paulo time. Other braces stay."""
    local = start.astimezone(PRACTICE_TIMEZONE)
    values = {"{nome}": patient_name, "{data}": local.strftime("%d/%m/%Y"), "{hora}": local.strftime("%H:%M")}
    for placeholder, value in values.items():
        text = text.replace(placeholder, value)
    return text
