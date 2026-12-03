import os
import shutil
import tempfile

# Configure an isolated SQLite database and upload folder BEFORE the app is imported
_TMP = tempfile.mkdtemp(prefix="chatgram-test-")
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_TMP}/test.db"
os.environ["UPLOAD_DIR"] = f"{_TMP}/uploads"
os.environ["SECRET_KEY"] = "test-secret-key-that-is-long-enough-for-hs256"
os.environ["AUTO_CREATE_TABLES"] = "false"
os.environ["DEV_SHOW_CODE"] = "true"
os.environ["LOGIN_CODE_RESEND_SECONDS"] = "0"
os.environ["STORY_CLEANUP"] = "false"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import Base, engine  # noqa: E402
import app.models  # noqa: E402,F401
from app.main import app as fastapi_app  # noqa: E402
from app.websocket.manager import manager  # noqa: E402


@pytest.fixture()
def client():
    import asyncio

    async def reset():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)

    asyncio.run(reset())
    manager.reset()
    from app.services.calls import calls

    calls.reset()
    from app.services.group_calls import group_calls

    group_calls.reset()
    from app.services import botfather, bots

    bots.reset()
    botfather.reset()
    with TestClient(fastapi_app) as c:
        yield c


def pytest_sessionfinish(session, exitstatus):
    shutil.rmtree(_TMP, ignore_errors=True)


_phone_counter = 0


def next_phone() -> str:
    global _phone_counter
    _phone_counter += 1
    return f"+9989012{_phone_counter:05d}"


def login_with_phone(client: TestClient, phone: str) -> dict:
    """Run send-code + sign-in and return the sign-in response body."""
    r = client.post("/api/auth/send-code", json={"phone": phone})
    assert r.status_code == 200, r.text
    code = r.json()["dev_code"]
    r = client.post("/api/auth/sign-in", json={"phone": phone, "code": code})
    assert r.status_code == 200, r.text
    return r.json()


def register(client: TestClient, name: str, last_name: str = "", username: str | None = None):
    """Create an account the Telegram way: phone -> code -> name."""
    phone = next_phone()
    body = login_with_phone(client, phone)
    assert body["status"] == "signup_required"
    r = client.post(
        "/api/auth/sign-up",
        json={"signup_token": body["signup_token"], "first_name": name.title(), "last_name": last_name},
    )
    assert r.status_code == 201, r.text
    data = r.json()
    headers = {"Authorization": f"Bearer {data['access_token']}"}
    if username:
        r = client.patch("/api/users/me", json={"username": username}, headers=headers)
        assert r.status_code == 200, r.text
    return {
        "id": data["user"]["id"],
        "phone": phone,
        "access": data["access_token"],
        "refresh": data["refresh_token"],
        "headers": headers,
    }


@pytest.fixture()
def make_user(client):
    def _make(name: str, **kw):
        return register(client, name, **kw)

    return _make
