"""Link previews and message translation."""

import httpx
from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.config import settings
from app.core.deps import CurrentUser
from app.services.link_preview import LinkPreview, fetch_preview

router = APIRouter(prefix="/api", tags=["tools"])


@router.get("/link-preview", response_model=LinkPreview | None)
async def link_preview(user: CurrentUser, url: str = Query(min_length=8, max_length=2048)) -> LinkPreview | None:
    if not settings.LINK_PREVIEWS:
        return None
    return await fetch_preview(url)


class TranslateIn(BaseModel):
    text: str = Field(min_length=1, max_length=5000)
    target: str = Field(min_length=2, max_length=10)
    source: str = Field(default="auto", max_length=10)


class TranslateOut(BaseModel):
    text: str
    source: str | None = None


@router.get("/translate/status")
async def translate_status(user: CurrentUser) -> dict:
    return {"server": bool(settings.TRANSLATE_URL)}


@router.post("/translate", response_model=TranslateOut)
async def translate(data: TranslateIn, user: CurrentUser) -> TranslateOut:
    if not settings.TRANSLATE_URL:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Translation is not set up on this server")
    payload = {"q": data.text, "source": data.source, "target": data.target, "format": "text"}
    if settings.TRANSLATE_API_KEY:
        payload["api_key"] = settings.TRANSLATE_API_KEY
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.post(settings.TRANSLATE_URL.rstrip("/") + "/translate", json=payload)
            r.raise_for_status()
            body = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="The translation service did not answer") from e
    detected = body.get("detectedLanguage", {}) if isinstance(body.get("detectedLanguage"), dict) else {}
    return TranslateOut(text=body.get("translatedText", ""), source=detected.get("language"))
