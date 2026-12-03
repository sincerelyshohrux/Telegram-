"""File storage abstraction.

`LocalStorage` writes into UPLOAD_DIR which FastAPI serves at /uploads.
To move to S3 later implement the `Storage` protocol (save/delete/open_path/url)
with boto3/aioboto3 and return it from `get_storage()`.
"""

import os
import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import aiofiles
from fastapi import HTTPException, UploadFile, status

from app.config import settings

CHUNK_SIZE = 1024 * 1024
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp"}
VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov", ".m4v"}
AUDIO_EXTENSIONS = {".mp3", ".m4a", ".ogg", ".oga", ".opus", ".wav", ".aac", ".webm", ".mp4"}
IMAGE_MIME_PREFIX = "image/"

# Magic numbers for the image types we render inline
_IMAGE_SIGNATURES: list[tuple[bytes, int]] = [
    (b"\xff\xd8\xff", 0),  # jpeg
    (b"\x89PNG\r\n\x1a\n", 0),  # png
    (b"GIF87a", 0),
    (b"GIF89a", 0),
    (b"WEBP", 8),  # RIFF....WEBP
]


@dataclass
class StoredFile:
    key: str  # storage key, e.g. "files/ab12cd....pdf"
    url: str  # public URL path, e.g. "/uploads/files/ab12cd....pdf"
    size: int
    original_name: str
    content_type: str
    is_image: bool
    kind: str = "file"  # image | video | audio | file


class Storage(Protocol):
    async def save(self, upload: UploadFile, folder: str, max_bytes: int) -> StoredFile: ...

    async def delete(self, key: str) -> None: ...

    def open_path(self, key: str) -> Path | None: ...

    def url_for(self, key: str) -> str: ...


def sanitize_filename(name: str | None) -> str:
    name = os.path.basename(name or "").strip()
    name = re.sub(r"[\x00-\x1f\x7f/\\]", "", name)
    if not name:
        name = "file"
    if len(name) > 200:
        stem, ext = os.path.splitext(name)
        name = stem[: 200 - len(ext)] + ext
    return name


def _looks_like_image(head: bytes) -> bool:
    for sig, offset in _IMAGE_SIGNATURES:
        if head[offset : offset + len(sig)] == sig:
            return True
    return False


class LocalStorage:
    def __init__(self, root: str, public_prefix: str = "/uploads") -> None:
        self.root = Path(root).resolve()
        self.public_prefix = public_prefix.rstrip("/")
        self.root.mkdir(parents=True, exist_ok=True)

    def url_for(self, key: str) -> str:
        return f"{self.public_prefix}/{key}"

    def open_path(self, key: str) -> Path | None:
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root) or not path.is_file():
            return None
        return path

    async def save(self, upload: UploadFile, folder: str, max_bytes: int) -> StoredFile:
        original = sanitize_filename(upload.filename)
        ext = os.path.splitext(original)[1].lower()
        if not re.fullmatch(r"\.[a-z0-9]{1,10}", ext or ""):
            ext = ""
        key = f"{folder}/{uuid.uuid4().hex}{ext}"
        target = self.root / key
        target.parent.mkdir(parents=True, exist_ok=True)

        size = 0
        head = b""
        try:
            async with aiofiles.open(target, "wb") as out:
                while chunk := await upload.read(CHUNK_SIZE):
                    if len(head) < 16:
                        head += chunk[: 16 - len(head)]
                    size += len(chunk)
                    if size > max_bytes:
                        raise HTTPException(
                            status_code=413,
                            detail=f"File is too large. Maximum size is {max_bytes // (1024 * 1024)} MB",
                        )
                    await out.write(chunk)
        except BaseException:
            target.unlink(missing_ok=True)
            raise

        if size == 0:
            target.unlink(missing_ok=True)
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File is empty")

        content_type = upload.content_type or "application/octet-stream"
        is_image = (
            content_type.startswith(IMAGE_MIME_PREFIX)
            and ext in IMAGE_EXTENSIONS
            and _looks_like_image(head)
        )
        if is_image:
            kind = "image"
        elif content_type.startswith("audio/") and ext in AUDIO_EXTENSIONS:
            kind = "audio"
        elif content_type.startswith("video/") and ext in VIDEO_EXTENSIONS:
            kind = "video"
        else:
            kind = "file"
        return StoredFile(
            key=key,
            url=self.url_for(key),
            size=size,
            original_name=original,
            content_type=content_type,
            is_image=is_image,
            kind=kind,
        )

    async def delete(self, key: str) -> None:
        path = self.open_path(key)
        if path is not None:
            path.unlink(missing_ok=True)


_storage: Storage | None = None


def get_storage() -> Storage:
    global _storage
    if _storage is None:
        _storage = LocalStorage(settings.UPLOAD_DIR)
    return _storage


def key_from_url(url: str | None) -> str | None:
    """Turn a public '/uploads/<key>' URL back into a storage key."""
    if url and url.startswith("/uploads/"):
        return url[len("/uploads/") :]
    return None
