"""Provider adapters. No credentials or recipient addresses enter logs/errors."""
from dataclasses import dataclass
import os
import logging

class _RedactBotURL(logging.Filter):
    def filter(self, record):
        message = record.getMessage()
        if "api.telegram.org/bot" in message:
            record.msg = re.sub(r"(https://api\.telegram\.org/bot)[^/\s]+", r"\1[redacted]", message)
            record.args = ()
        return True

import re
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL
import httpx
logging.getLogger("httpx").addFilter(_RedactBotURL())

@dataclass(frozen=True)
class DeliveryResult:
    status: str
    provider_id: str | None = None
    error: str | None = None
    retry_after: int | None = None

async def subscription_outcome(operation) -> bool | None:
    """Only a provider acknowledgement counts. Unknown acceptance stops fallback."""
    try:
        result = await operation
        if result.status == "sent":
            return True
        if result.status in {"failed", "skipped", "retry"}:
            return False
    except Exception:
        # Never log addresses, chat IDs, failure bodies or bot URLs.
        logging.getLogger(__name__).warning("Subscription provider outcome unknown")
    return None


def _env(*names):
    return next((os.getenv(name, "").strip() for name in names if os.getenv(name, "").strip()), "")

def _key(value):
    text = str(value or uuid4())
    try:
        return str(UUID(text))
    except ValueError:
        return str(uuid5(NAMESPACE_URL, "caucashub-notification:" + text))

def _json(response):
    try:
        value = response.json()
        return value if isinstance(value, dict) else {}
    except (ValueError, TypeError):
        return {}

def _retry_after(response, body=None):
    value = response.headers.get("Retry-After")
    if value is None and body:
        value = body.get("parameters", {}).get("retry_after")
    try:
        return min(1800, max(1, int(value)))
    except (TypeError, ValueError):
        return 60

async def _post_email(client, provider, secret, sender, to, subject, html, key):
    if provider == "resend":
        url = "https://api.resend.com/emails"
        headers = {"Authorization": "Bearer " + secret, "Idempotency-Key": key}
        payload = {"from": f"CaucasHub <{sender}>", "to": [to], "subject": subject, "html": html}
        id_field = "id"
    else:
        url = "https://api.brevo.com/v3/smtp/email"
        headers = {"api-key": secret}
        payload = {"sender": {"name": "CaucasHub", "email": sender}, "to": [{"email": to}],
                   "subject": subject, "htmlContent": html, "headers": {"idempotencyKey": key}}
        id_field = "messageId"
    try:
        response = await client.post(url, headers=headers, json=payload)
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
        return DeliveryResult("retry", error=f"{provider}_connection_unavailable", retry_after=60)
    except httpx.TransportError:
        return DeliveryResult("unknown", error=f"{provider}_transport_uncertain")

    status, body = response.status_code, _json(response)
    if 200 <= status < 300:
        identifier = body.get(id_field)
        if isinstance(identifier, str) and identifier.strip():
            return DeliveryResult("sent", provider_id=identifier[:250])
        return DeliveryResult("unknown", error=f"{provider}_invalid_success")
    if provider == "brevo" and status == 400 and body.get("code") == "duplicate_parameter":
        return DeliveryResult("sent", error="brevo_idempotent_replay")
    if status == 429:
        return DeliveryResult("retry", error=f"{provider}_rate_limit", retry_after=_retry_after(response, body))
    uncertain = status >= 500 or status in (408, 409)
    return DeliveryResult("unknown" if uncertain else "failed", error=f"{provider}_http_{status}")


async def send_email(to, subject, html, *, idempotency_key=None):
    if not isinstance(to, str) or not re.fullmatch(r"[^@\s\r\n]+@[^@\s\r\n]+\.[^@\s\r\n]+", to):
        return DeliveryResult("skipped", error="invalid_email")
    # Prefer the domain-scoped sender. Railway egress IP changes can block Brevo.
    providers = [("resend", _env("RESEND_API_KEY")), ("brevo", _env("BREVO_API_KEY"))]
    if _env("NOTIFICATION_EMAIL_PRIMARY").lower() == "brevo":
        providers.reverse()
    providers = [(name, secret) for name, secret in providers if secret]
    if not providers:
        return DeliveryResult("skipped", error="email_not_configured")
    key = _key(idempotency_key)
    sender = _env("NOTIFICATION_FROM_EMAIL") or "noreply@caucashub.ge"
    async with httpx.AsyncClient(timeout=12.0) as client:
        for provider, secret in providers:
            result = await _post_email(client, provider, secret, sender, to, subject, html, key)
            logging.getLogger("uvicorn.error.notifications").info(
                "[NOTIFICATIONS] email_attempt provider=%s outcome=%s reason=%s",
                provider, result.status, result.error or "-")
            # Never resend after an uncertain write, idempotency conflict, invalid
            # recipient or throttling. Only an explicit access denial can fail over.
            if result.error not in (f"{provider}_http_401", f"{provider}_http_403"):
                return result
    return result


async def send_telegram(chat_id, text, *, idempotency_key=None):
    del idempotency_key  # Telegram sendMessage has no client idempotency field.
    if not isinstance(chat_id, (str, int)) or isinstance(chat_id, bool):
        return DeliveryResult("skipped", error="telegram_not_linked")
    chat = str(chat_id).strip()
    if not re.fullmatch(r"-?[1-9]\d{0,19}", chat):
        return DeliveryResult("skipped", error="telegram_not_linked")
    token = _env("CAUCASHUB_TG_BOT_TOKEN", "TG_BOT_TOKEN", "TELEGRAM_BOT_TOKEN")
    if not token:
        return DeliveryResult("skipped", error="telegram_not_configured")
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            response = await client.post("https://api.telegram.org/bot" + token + "/sendMessage",
                json={"chat_id": chat, "text": str(text)[:4000], "disable_web_page_preview": True})
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout):
        return DeliveryResult("retry", error="telegram_connection_unavailable", retry_after=60)
    except httpx.TransportError:
        return DeliveryResult("unknown", error="telegram_transport_uncertain")
    body = _json(response)
    if response.status_code == 200 and body.get("ok") is True:
        identifier = (body.get("result") or {}).get("message_id")
        if isinstance(identifier, int) and not isinstance(identifier, bool):
            return DeliveryResult("sent", provider_id=str(identifier))
        return DeliveryResult("unknown", error="telegram_invalid_success")
    error_code = body.get("error_code", response.status_code)
    if response.status_code == 429 or error_code == 429:
        return DeliveryResult("retry", error="telegram_rate_limit", retry_after=_retry_after(response, body))
    if response.status_code >= 500 or (isinstance(error_code, int) and error_code >= 500):
        return DeliveryResult("unknown", error="telegram_server_uncertain")
    return DeliveryResult("failed", error="telegram_http_" + str(response.status_code))

async def configuration_health(*, probe_email=False):
    """Read-only provider probes; never send a test message or expose identities."""
    def record(provider, configured, status=None, error=None):
        logging.getLogger("uvicorn.error.notifications").info(
            "[NOTIFICATIONS] provider_probe provider=%s configured=%s http_status=%s error=%s",
            provider, "true" if configured else "false", status if status is not None else "-", error or "-")

    result = {"email": "not_configured", "telegram": "not_configured"}
    token = _env("CAUCASHUB_TG_BOT_TOKEN", "TG_BOT_TOKEN", "TELEGRAM_BOT_TOKEN")
    brevo, resend = _env("BREVO_API_KEY"), _env("RESEND_API_KEY")
    async with httpx.AsyncClient(timeout=8.0) as client:
        if token:
            try:
                response = await client.get("https://api.telegram.org/bot" + token + "/getMe")
                result["telegram"] = "ready" if response.status_code == 200 and _json(response).get("ok") is True else "unavailable"
            except httpx.TransportError:
                result["telegram"] = "unreachable"
        # Startup only checks configuration. Account access is neither necessary
        # nor sufficient for sending. Keep explicit read-only diagnostics available.
        if not probe_email:
            if brevo or resend:
                result["email"] = "configured"
            record("brevo", bool(brevo))
            record("resend", bool(resend))
            return result
        if brevo:
            try:
                response = await client.get("https://api.brevo.com/v3/account", headers={"api-key": brevo})
                result["email"] = "ready" if response.status_code == 200 else "unavailable"
                record("brevo", True, response.status_code)
            except httpx.TransportError as error:
                result["email"] = "unreachable"
                record("brevo", True, error=type(error).__name__)
        else:
            record("brevo", False)
        if resend:
            # Sending-only keys may be unable to list domains; this is not a send failure.
            try:
                response = await client.get("https://api.resend.com/domains",
                                            headers={"Authorization": "Bearer " + resend})
                if not brevo:
                    result["email"] = "ready" if response.status_code == 200 else "configured"
                record("resend", True, response.status_code)
            except httpx.TransportError as error:
                if not brevo:
                    result["email"] = "unreachable"
                record("resend", True, error=type(error).__name__)
        else:
            record("resend", False)
    return result
