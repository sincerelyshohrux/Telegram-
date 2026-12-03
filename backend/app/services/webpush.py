"""Web Push without third-party push libraries.

- Payload encryption: RFC 8291 (message encryption for Web Push) with the aes128gcm
  content coding of RFC 8188, one record.
- Sender identification: VAPID (RFC 8292), an ES256-signed JWT.

The VAPID key pair comes from VAPID_PRIVATE_KEY or is generated once and kept in
VAPID_KEY_FILE. Changing it invalidates every browser subscription (clients resubscribe).
"""

import base64
import hashlib
import hmac
import json
import logging
import os
import struct
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.config import settings

log = logging.getLogger(__name__)

RECORD_SIZE = 4096


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def b64u_decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _hkdf(salt: bytes, ikm: bytes, info: bytes, length: int) -> bytes:
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    return hmac.new(prk, info + b"\x01", hashlib.sha256).digest()[:length]


def _public_bytes(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def encrypt(payload: bytes, p256dh: str, auth: str, *, _private: ec.EllipticCurvePrivateKey | None = None,
            _salt: bytes | None = None) -> bytes:
    """Encrypt a push message body for one subscription (aes128gcm)."""
    ua_public = b64u_decode(p256dh)
    auth_secret = b64u_decode(auth)
    if len(ua_public) != 65 or len(auth_secret) < 16:
        raise ValueError("invalid subscription keys")
    if len(payload) > RECORD_SIZE - 16 - 1 - 86:
        raise ValueError("payload too large")
    ua_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public)
    as_private = _private or ec.generate_private_key(ec.SECP256R1())
    as_public = _public_bytes(as_private.public_key())
    shared = as_private.exchange(ec.ECDH(), ua_key)

    ikm = _hkdf(auth_secret, shared, b"WebPush: info\x00" + ua_public + as_public, 32)
    salt = _salt or os.urandom(16)
    cek = _hkdf(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    ciphertext = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)  # \x02 = last record, no padding
    header = salt + struct.pack("!IB", RECORD_SIZE, len(as_public)) + as_public
    return header + ciphertext


# --- VAPID -----------------------------------------------------------------------

_vapid: ec.EllipticCurvePrivateKey | None = None


def _load_or_create_key() -> ec.EllipticCurvePrivateKey:
    if settings.VAPID_PRIVATE_KEY:
        raw = b64u_decode(settings.VAPID_PRIVATE_KEY.strip())
        return ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1())
    path = Path(settings.VAPID_KEY_FILE)
    if path.exists():
        data = json.loads(path.read_text())
        return ec.derive_private_key(int.from_bytes(b64u_decode(data["private_key"]), "big"), ec.SECP256R1())
    key = ec.generate_private_key(ec.SECP256R1())
    raw = key.private_numbers().private_value.to_bytes(32, "big")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"private_key": b64u(raw), "public_key": b64u(_public_bytes(key.public_key()))}))
    try:
        path.chmod(0o600)
    except OSError:
        pass
    log.info("Generated a new VAPID key pair in %s", path)
    return key


def vapid_key() -> ec.EllipticCurvePrivateKey:
    global _vapid
    if _vapid is None:
        _vapid = _load_or_create_key()
    return _vapid


def public_key() -> str:
    """applicationServerKey for PushManager.subscribe()."""
    return b64u(_public_bytes(vapid_key().public_key()))


def vapid_headers(endpoint: str) -> dict[str, str]:
    parts = urlsplit(endpoint)
    claims = {"aud": f"{parts.scheme}://{parts.netloc}", "exp": int(time.time()) + 12 * 3600,
              "sub": settings.VAPID_SUBJECT}
    token = jwt.encode(claims, vapid_key(), algorithm="ES256", headers={"typ": "JWT"})
    return {"Authorization": f"vapid t={token}, k={public_key()}"}


async def send(endpoint: str, p256dh: str, auth: str, payload: dict, *, ttl: int = 86400,
               urgency: str = "normal", topic: str | None = None) -> int:
    """POST one push message. Returns the push service's status code (404/410 = subscription gone)."""
    body = encrypt(json.dumps(payload, separators=(",", ":")).encode(), p256dh, auth)
    headers = {
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(ttl),
        "Urgency": urgency,
        **vapid_headers(endpoint),
    }
    if topic:
        headers["Topic"] = topic[:32]
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.post(endpoint, content=body, headers=headers)
    if r.status_code >= 400:
        log.info("push to %s failed: %s %s", urlsplit(endpoint).netloc, r.status_code, r.text[:200])
    return r.status_code
