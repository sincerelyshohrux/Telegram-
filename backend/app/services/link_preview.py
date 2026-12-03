"""Fetch Open Graph data for link previews, safely (no requests to private networks)."""

import asyncio
import ipaddress
import re
import socket
import time
from html import unescape
from urllib.parse import urljoin, urlparse

import httpx
from pydantic import BaseModel

MAX_BYTES = 512 * 1024
TIMEOUT = 5.0
CACHE_TTL = 6 * 3600
_cache: dict[str, tuple[float, "LinkPreview | None"]] = {}


class LinkPreview(BaseModel):
    url: str
    site_name: str | None = None
    title: str | None = None
    description: str | None = None
    image: str | None = None


class UnsafeUrl(Exception):
    pass


async def _check_host(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise UnsafeUrl("Only http(s) links")
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror as e:
        raise UnsafeUrl("Unknown host") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            raise UnsafeUrl("Private address")


_META_RE = re.compile(r"<meta\s+[^>]*>", re.I)
_ATTR_RE = re.compile(r'([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|\'([^\']*)\')')
_TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.I | re.S)


def parse_html(html: str, base_url: str) -> LinkPreview:
    meta: dict[str, str] = {}
    for tag in _META_RE.findall(html):
        attrs = {m[0].lower(): (m[2] or m[3]) for m in _ATTR_RE.findall(tag)}
        key = (attrs.get("property") or attrs.get("name") or "").lower()
        if key and "content" in attrs and key not in meta:
            meta[key] = unescape(attrs["content"]).strip()
    title = meta.get("og:title") or meta.get("twitter:title")
    if not title:
        m = _TITLE_RE.search(html)
        title = unescape(m.group(1)).strip() if m else None
    image = meta.get("og:image") or meta.get("twitter:image")
    if image:
        image = urljoin(base_url, image)
        if not image.startswith(("http://", "https://")):
            image = None
    desc = meta.get("og:description") or meta.get("description") or meta.get("twitter:description")
    return LinkPreview(
        url=base_url,
        site_name=meta.get("og:site_name") or urlparse(base_url).hostname,
        title=(title or None) and title[:200],
        description=(desc or None) and desc[:300],
        image=image,
    )


async def fetch_preview(url: str, client: httpx.AsyncClient | None = None) -> LinkPreview | None:
    hit = _cache.get(url)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return hit[1]
    result: LinkPreview | None = None
    own = client is None
    client = client or httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False, headers={"User-Agent": "ChatgramBot/1.0 (link preview)"})
    try:
        current = url
        for _ in range(4):  # follow redirects ourselves so every hop is checked
            await _check_host(current)
            async with client.stream("GET", current) as resp:
                if resp.is_redirect and resp.headers.get("location"):
                    current = urljoin(current, resp.headers["location"])
                    continue
                if resp.status_code != 200 or "html" not in resp.headers.get("content-type", ""):
                    break
                body = b""
                async for chunk in resp.aiter_bytes():
                    body += chunk
                    if len(body) > MAX_BYTES:
                        break
                result = parse_html(body.decode(resp.encoding or "utf-8", errors="replace"), current)
                result.url = url
                break
    except (UnsafeUrl, httpx.HTTPError):
        result = None
    finally:
        if own:
            await client.aclose()
    if result and not (result.title or result.description):
        result = None
    _cache[url] = (time.time(), result)
    if len(_cache) > 2000:
        for k in list(_cache)[:500]:
            _cache.pop(k, None)
    return result
