"""SMS delivery for login codes.

Only a console provider is built in: it writes the code to the backend log, which is
enough for personal use (and the code is also pushed to your other logged-in devices,
like Telegram does). To send real SMS, implement `SmsProvider.send` for a gateway
(e.g. Eskiz.uz, Twilio) and register it in `get_sms_provider()`.
"""

import logging
from typing import Protocol

from app.config import settings

logger = logging.getLogger("chatgram.sms")


class SmsProvider(Protocol):
    async def send(self, phone: str, text: str) -> None: ...


class ConsoleSmsProvider:
    async def send(self, phone: str, text: str) -> None:
        logger.warning("SMS to %s: %s", phone, text)


def get_sms_provider() -> SmsProvider:
    name = settings.SMS_PROVIDER.lower()
    if name == "console":
        return ConsoleSmsProvider()
    raise RuntimeError(f"Unknown SMS_PROVIDER: {settings.SMS_PROVIDER!r}")
