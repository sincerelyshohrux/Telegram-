import asyncio

import httpx

from app.services import link_preview as lp

HTML = """<html><head><title>Fallback</title>
<meta property="og:title" content="Chatgram &amp; friends">
<meta property='og:description' content='A Telegram clone'>
<meta property="og:image" content="/img/cover.png">
<meta property="og:site_name" content="Example">
</head></html>"""


def test_parse_html():
    p = lp.parse_html(HTML, "https://example.com/page")
    assert p.title == "Chatgram & friends" and p.description == "A Telegram clone"
    assert p.image == "https://example.com/img/cover.png" and p.site_name == "Example"


def test_fetch_preview_and_ssrf(monkeypatch):
    async def ok_host(url):
        if "internal" in url:
            raise lp.UnsafeUrl("private")

    monkeypatch.setattr(lp, "_check_host", ok_host)
    lp._cache.clear()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/r":
            return httpx.Response(302, headers={"location": "https://example.com/page"})
        if request.url.path == "/to-internal":
            return httpx.Response(302, headers={"location": "http://internal/secret"})
        return httpx.Response(200, headers={"content-type": "text/html; charset=utf-8"}, text=HTML)

    async def run(url):
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            return await lp.fetch_preview(url, c)

    p = asyncio.run(run("https://example.com/r"))
    assert p is not None and p.title == "Chatgram & friends" and p.url == "https://example.com/r"
    assert asyncio.run(run("https://example.com/to-internal")) is None
    assert asyncio.run(run("http://internal/x")) is None


def test_check_host_blocks_private():
    for url in ("http://127.0.0.1/", "http://localhost:8000/", "http://10.0.0.5/", "ftp://example.com/"):
        try:
            asyncio.run(lp._check_host(url))
        except lp.UnsafeUrl:
            continue
        raise AssertionError(url)


def test_translate_off(client, make_user):
    a = make_user("alice")
    assert client.get("/api/translate/status", headers=a["headers"]).json() == {"server": False}
    assert client.post("/api/translate", json={"text": "hi", "target": "uz"}, headers=a["headers"]).status_code == 503
