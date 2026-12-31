"""Send password reset links through Resend's HTTPS API."""

from dataclasses import dataclass, field
import json
import logging
import os
import re
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

_log = logging.getLogger(__name__)


@dataclass(frozen=True)
class ResetMailer:
    origin: str
    sender: str
    api_key: str = field(repr=False)

    @classmethod
    def from_environment(cls):
        origin = os.environ.get("CHESSPLEASE_PUBLIC_URL", "").strip().rstrip("/")
        sender = os.environ.get("CHESSPLEASE_RESET_FROM")
        api_key = os.environ.get("RESEND_API_KEY", "").strip()
        if not (origin and sender and api_key):
            return None
        if not re.fullmatch(r"re_[A-Za-z0-9_-]+", api_key):
            _log.warning("Password reset disabled: RESEND_API_KEY must contain only the Resend API key")
            return None
        try:
            parsed = urlsplit(origin)
            valid = (
                parsed.scheme == "https" and parsed.hostname and parsed.username is None
                and not (parsed.path or parsed.query or parsed.fragment or re.search(r"\s", origin))
            )
        except ValueError:
            valid = False
        if not valid:
            _log.warning("Password reset disabled: CHESSPLEASE_PUBLIC_URL must be an HTTPS site origin")
            return None
        return cls(origin, sender, api_key)

    def send(self, email: str, token: str) -> None:
        link = f"{self.origin}/review#reset-password={token}"
        body = json.dumps({
            "from": self.sender,
            "to": [email],
            "subject": "Reset your ChessPlease password",
            "text": f"Choose a new password here:\n{link}\n\n"
                    "This link expires in 30 minutes and works once. "
                    "If you didn't request it, you can ignore this email.",
        }).encode()
        request = Request("https://api.resend.com/emails", data=body, headers={
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "User-Agent": "ChessPlease/1.0",
        })
        try:
            with urlopen(request, timeout=10):
                pass
        except (OSError, ValueError):
            _log.warning("Password reset email delivery failed")
