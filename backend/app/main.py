import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database import create_all
from app.routers import (
    account,
    auth,
    bot_api,
    calls,
    chat_tools,
    chats,
    contacts,
    extras,
    files,
    folders,
    messages,
    polls,
    push,
    qr,
    search,
    secret,
    sessions,
    stickers,
    storage,
    stories,
    tools,
    topics,
    users,
    ws,
)

logging.basicConfig(level=logging.DEBUG if settings.DEBUG else logging.INFO)


async def _ensure_botfather() -> None:
    from app.database import SessionLocal
    from app.services.botfather import ensure_botfather

    try:
        async with SessionLocal() as db:
            await ensure_botfather(db)
    except Exception:  # e.g. migrations not applied yet
        logging.getLogger(__name__).warning("Could not create BotFather (run 'alembic upgrade head')", exc_info=True)


@asynccontextmanager
async def lifespan(_: FastAPI):
    Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
    if settings.AUTO_CREATE_TABLES:
        await create_all()
    await _ensure_botfather()
    tasks = [asyncio.create_task(stories.cleanup_loop()), asyncio.create_task(extras.scheduler_loop())] if settings.STORY_CLEANUP else []
    yield
    for t in tasks:
        t.cancel()


app = FastAPI(title=settings.APP_NAME, version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _format_loc(loc: tuple) -> str:
    parts = [str(p) for p in loc if p not in ("body", "query", "path", "form")]
    return ".".join(parts) or "request"


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = []
    for err in exc.errors():
        msg = str(err.get("msg", "Invalid value")).removeprefix("Value error, ")
        errors.append({"field": _format_loc(tuple(err.get("loc", ()))), "message": msg})
    detail = "; ".join(f"{e['field']}: {e['message']}" for e in errors) or "Invalid request"
    return JSONResponse(
        status_code=422,
        content={"detail": detail, "errors": errors},
    )


app.include_router(auth.router)
app.include_router(qr.router)
app.include_router(users.router)
app.include_router(chats.router)
app.include_router(messages.router)
app.include_router(files.router)
app.include_router(folders.router)
app.include_router(sessions.router)
app.include_router(stickers.router)
app.include_router(calls.router)
app.include_router(calls.gc_router)
app.include_router(stories.router)
app.include_router(contacts.router)
app.include_router(storage.router)
app.include_router(extras.router)
app.include_router(polls.router)
app.include_router(tools.router)
app.include_router(search.router)
app.include_router(topics.router)
app.include_router(account.router)
app.include_router(secret.router)
app.include_router(push.router)
app.include_router(chat_tools.router)
app.include_router(bot_api.router)
app.include_router(bot_api.user_router)
app.include_router(ws.router)

Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=settings.UPLOAD_DIR), name="uploads")


@app.get("/api/health", tags=["health"])
async def health() -> dict:
    return {"status": "ok", "app": settings.APP_NAME}
