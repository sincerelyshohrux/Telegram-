import os
import shutil
import tempfile

# Configure an isolated SQLite database and upload folder BEFORE the app is imported
_TMP = tempfile.mkdtemp(prefix="chatgram-test-")
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_TMP}/test.db"
os.environ["UPLOAD_DIR"] = f"{_TMP}/uploads"
os.environ["SECRET_KEY"] = "test-secret-key-that-is-long-enough-for-hs256"
os.environ["AUTO_CREATE_TABLES"] = "false"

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
    with TestClient(fastapi_app) as c:
        yield c


def pytest_sessionfinish(session, exitstatus):
    shutil.rmtree(_TMP, ignore_errors=True)


def register(client: TestClient, username: str, password: str = "secret123", display_name: str | None = None):
    r = client.post(
        "/api/auth/register",
        json={"username": username, "display_name": display_name or username.title(), "password": password},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    return {
        "id": body["user"]["id"],
        "access": body["access_token"],
        "refresh": body["refresh_token"],
        "headers": {"Authorization": f"Bearer {body['access_token']}"},
    }


@pytest.fixture()
def make_user(client):
    def _make(username: str, **kw):
        return register(client, username, **kw)

    return _make
