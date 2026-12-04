# Chatgram

A Telegram-like messenger for personal use: FastAPI + WebSockets on the backend,
React + Vite + TypeScript + Tailwind on the frontend, PostgreSQL in Docker (SQLite for quick local runs).

## Features

- Telegram-style login: phone number → one-time code → first/last name; JWT access + rotating refresh tokens
- Profile: avatar, first/last name, bio, optional unique @username (set later in profile settings)
- Search users by username, name or full phone number, start 1-to-1 chats
- Groups: name + photo, add/remove members, admins, leave group
- Text messages, replies, edit and delete (for everyone)
- Images (inline preview + full-screen view) and files up to 20 MB, download with original name
- Realtime over WebSocket: new / edited / deleted messages, typing indicator, online status and "last seen"
- Read receipts (✓ sent, ✓✓ read) and unread counters in the chat list
- Infinite scroll for history (cursor pagination), search inside a chat
- Reactions (menu or double-click for ❤️), forward to any chat, pinned messages, Saved Messages
- Voice messages (record in the browser), inline video and audio players
- Group voice/video chats in groups and channels (mesh WebRTC, up to `GROUP_CALL_MAX` = 8 people):
  join bar, speaking indicator, mute, camera, minimise
- Topics in groups (forum mode: General + named topics with icons, close/reopen, delete) and
  comments under channel posts
- Round video messages (up to 60 s) recorded from the camera, played muted in a loop and with
  sound on click
- Global search across all your chats (people, chats, channels and messages; click a result to
  jump to it) and Shared Media / Files / Links / Voice / Music tabs in chat info
- Text formatting (bold, italic, strikethrough, monospace, spoiler, links) with a selection
  toolbar and shortcuts; link previews (fetched server-side, private addresses blocked);
  message translation (built-in Chrome translator, or a LibreTranslate server via `TRANSLATE_URL`)
- Polls and quizzes: anonymous or public, multiple answers, quiz mode with explanation, live
  results, retract vote, stop poll
- Mute chats (1 hour … forever), send without sound, scheduled messages, block users,
  invite links for groups and channels (`/invite/<token>`)
- Contacts: add people by phone number under your own name, with private notes; saved names
  are used in chat titles and call history
- Archive: right-click a chat → Archive; a new message brings it back
- Channels: broadcast chats where only admins post, subscribers read; description, public link
  (`/join/<link>`), channel search, view counters on posts
- Stories: photo/video from the camera or gallery, captions, 24-hour expiry, viewers list, reactions and private replies, story rings in the chat list
- Voice and video calls (WebRTC, peer-to-peer) with mute / camera toggle, ringtones and a Calls tab with history
- Emoji picker and stickers: built-in "Chatty" set, create your own sets from images, add sets from stickers others send
- Telegram Desktop-style layout: folder rail, chat list with Contacts / Calls / Chats / Settings tabs, floating chat header
- Chat folders (custom + recommended "Unread", "Personal", "Groups"), synced across devices
- Settings: My Profile, General (send with Enter / Ctrl+Enter, large emoji), Notifications and Sounds
  (browser notifications, sound), Privacy and Security (who sees your phone number and last seen),
  Active Sessions (see and terminate logged-in devices), Appearance (dark mode, accent colour,
  wallpaper, text size), Chat Folders
- Appearance: color themes (Day Classic, Day, Night Accent, System), Auto-Night (system or
  22:00–07:00), bubble mode, your name colour (seen by others in groups), font, app icon
- Profile: birthday (🎂 shown on the day), name colour
- Folders: emoji icon, tag colour shown in the chat list, channels, excluded chats
- Data and Storage: media you open is cached in the browser (service worker); a Storage Usage
  page shows it by type and by chat, clears it, and drops old files per "Keep media" limits
- Bots: BotFather creates bots and tokens; Telegram-compatible Bot API (long polling or webhooks),
  inline keyboards with callback buttons, bot command menu and `/` suggestions
- Two-step verification (extra password after the login code), optional HTTPS via Caddy
- Secret chats: end-to-end encrypted in the browser (ECDH P-256 + AES-GCM), tied to one device, with an encryption-key picture to compare
- Albums, photo editor (crop, rotate, draw), selecting several messages
- Drafts synced between your devices, auto-delete timer, locations (also live), contacts, GIFs
- Channel management like Telegram: admin rights, removed users, signatures, allowed reactions,
  discussion group, reports
- Interface in English, Uzbek and Russian (Settings → Language)
- Installable app (PWA) that opens offline, and push notifications for messages and calls
  while the app is closed
- Light / dark theme, responsive layout (one panel at a time on phones)

## Project layout

```
backend/            FastAPI app (app/), Alembic migrations, pytest tests
  app/main.py       app factory, CORS, routers, /uploads static files
  app/routers/      auth, users, chats, messages, files, ws
  app/services/     business logic + storage interface (LocalStorage; add S3 later)
  app/websocket/    ConnectionManager (user_id -> sockets)
frontend/           React app (Vite), served by nginx in Docker
docker-compose.yml  postgres + backend + frontend
```

## Run with Docker (recommended)

```bash
cp .env.example .env          # then set SECRET_KEY to a long random string
docker compose up --build
```

Open **http://localhost:3000**. The API docs are at http://localhost:8000/docs.
If you see `port is already allocated`, another program uses that port: set a free one in
`.env`, e.g. `BACKEND_PORT=8001` or `FRONTEND_PORT=3001`, and run `docker compose up` again.
Migrations run automatically when the backend container starts. Data lives in the
`pgdata` and `uploads` Docker volumes.

### HTTPS

Browsers only allow the camera, microphone, push notifications and app
install on `https://` (or `localhost`). A Caddy proxy is included behind a
compose profile:

```bash
docker compose --profile https up -d --build
```

- Without `DOMAIN` it serves **https://localhost** with a self-signed
  certificate (accept the browser warning once).
- With a domain pointed at the server and ports 80/443 open, set
  `DOMAIN=chat.example.com` and an empty `CADDY_TLS=` in `.env`; Caddy then
  gets and renews a Let's Encrypt certificate. Add `https://chat.example.com`
  to `CORS_ORIGINS`.

## Two-step verification

Settings → Privacy and Security → Two-Step Verification sets an extra password.
After the login code (or QR scan) a new device then also has to enter it.
Wrong passwords are limited to 5 tries per 10 minutes.

## Run without Docker

You need two programs, both free:

| Program | Version | Check it | Download |
|---|---|---|---|
| Python | 3.11 or newer | `python3 --version` | https://www.python.org/downloads/ |
| Node.js | 18 or newer | `node --version` | https://nodejs.org/ (LTS) |

No database server is needed: without Docker the app uses **SQLite**, a single
file (`backend/chatgram.db`). The backend and the frontend run in **two
terminals** side by side.

### 1. Get the code

```bash
git clone https://github.com/sincerelyshohrux/Telegram-.git chatgram
cd chatgram
```

### 2. Backend (terminal 1)

macOS / Linux:

```bash
cd backend
python3 -m venv .venv                 # a private Python environment for the project
source .venv/bin/activate             # the prompt now starts with (.venv)
pip install -r requirements.txt
cp ../.env.example .env               # settings; defaults work as they are
alembic upgrade head                  # creates the database tables in chatgram.db
uvicorn app.main:app --reload --port 8000
```

Windows (PowerShell):

```powershell
cd backend
py -m venv .venv
.venv\Scripts\Activate.ps1           # if blocked: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
pip install -r requirements.txt
copy ..\.env.example .env
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Leave it running. `http://localhost:8000/api/health` should answer
`{"status":"ok"}`, and `http://localhost:8000/docs` shows the API.

Before letting other people use it, open `backend/.env` and set your own
`SECRET_KEY` (generate one with
`python3 -c "import secrets; print(secrets.token_urlsafe(48))"`) and
`DEV_SHOW_CODE=false`.

### 3. Frontend (terminal 2)

```bash
cd frontend
npm install                           # first time only
npm run dev
```

Open **http://localhost:5173** and log in with any phone number. The code is
shown on the login screen (`DEV_SHOW_CODE=true`) and printed in terminal 1.

The dev server forwards `/api`, `/uploads` and `/ws` to `http://localhost:8000`.
If the backend runs elsewhere: `VITE_BACKEND_URL=http://host:8000 npm run dev`.

### Next time

Only the last command of each part is needed:

```bash
# terminal 1
cd backend && source .venv/bin/activate      # Windows: .venv\Scripts\Activate.ps1
alembic upgrade head                         # only after you pulled new code
uvicorn app.main:app --reload --port 8000

# terminal 2
cd frontend && npm run dev
```

### Optimized build (no hot reload)

```bash
cd frontend
npm run build                     # creates frontend/dist
npm run preview -- --port 3000    # serves dist and still forwards /api, /ws, /uploads
```

and start the backend without `--reload`. Then use http://localhost:3000.

### Open it from your phone on the same Wi-Fi

Start the frontend with `npm run dev -- --host` and open the `Network:` address
it prints (e.g. `http://192.168.1.20:5173`). Add that address to
`CORS_ORIGINS` in `backend/.env`. Browsers only allow camera/microphone
(calls, voice and video messages) on `https://` or `localhost`; for real use
on other devices see [HTTPS](#https).

### PostgreSQL instead of SQLite (optional)

Create a database and put its address in `backend/.env`, then run
`alembic upgrade head` again:

```
DATABASE_URL=postgresql://chatgram:chatgram@localhost:5432/chatgram
```

### Common problems

- **`address already in use`** — another program uses the port: run the
  backend with `--port 8001` and the frontend with
  `VITE_BACKEND_URL=http://localhost:8001 npm run dev`.
- **`no such table`** — run `alembic upgrade head` in `backend` (with the
  `.venv` activated).
- **`command not found: alembic` / `uvicorn`** — the `.venv` isn't
  activated in this terminal; run the `activate` line again.
- **Blank page or "Network Error"** — the backend in terminal 1 isn't running.
- **Start over with an empty app** — stop the backend, delete
  `backend/chatgram.db` and `backend/uploads`, run `alembic upgrade head`.

## Install as an app, push notifications

**Install:** Chrome / Edge show an install icon in the address bar, and
Settings shows **Install Chatgram App**. On iPhone/iPad: Safari → Share →
**Add to Home Screen**. The installed app opens in its own window and starts
even without a connection (it says "Waiting for network…" and catches up
when you're back online).

**Push notifications** (new messages and calls while Chatgram is closed):
Settings → Notifications and Sounds → **Push Notifications**. They are sent
only to devices that don't have Chatgram open, never for muted chats or
silent messages, and turning off **Show Message Text** hides the text in
them too. Logging out stops them for that browser.

Requirements:
- `https://` or `localhost` (see [HTTPS](#https)); plain `http://192.168…` won't work.
- iPhone/iPad: iOS 16.4+, and only in the app added to the Home Screen.
- The server must reach the browsers' push services on the internet
  (Google, Mozilla, Microsoft, Apple).

The server signs pushes with a VAPID key that is created on first use in
`backend/data/vapid.json` (a Docker volume when using Compose). Keep that
file: with a new key every browser has to turn push on again. You can also
set `VAPID_PRIVATE_KEY` in `.env`, and `VAPID_SUBJECT=mailto:you@example.com`.

## Secret chats

Open someone's profile → **Start Secret Chat**. They accept it on one of their devices, and from then on
the chat lives only in those two browsers:

- Each browser makes its own key pair (WebCrypto, the private key can't be exported) and keeps it in IndexedDB.
  The server only stores the public keys.
- The chat key comes from ECDH between the two devices; text and files are encrypted with AES-256-GCM
  before they are sent. The server keeps ciphertext only — no text, no file names.
- No forwarding, editing, stickers, GIFs, polls or locations; no server-side drafts or search.
- **Encryption key** (🔑 in the header) shows 4 emoji + a code: if both phones show the same, nobody is in the middle.
- Logging out on that device (or terminating its session) closes the chat for good.
- Needs HTTPS (or `localhost`): browsers only offer WebCrypto on secure pages.

## Languages

Settings → **Language** switches the interface between English, O'zbekcha and
Русский (the browser's language is used the first time). Texts are wrapped in
`tr('English text')` (`frontend/src/i18n.ts`) and translated in
`frontend/src/locales/uz.ts` and `ru.ts`, keyed by the English wording; a text
missing there simply shows in English. To add a language, add a file to
`locales/` and an entry to `LANGUAGES` in `i18n.ts`.

## GIFs and maps

- **GIFs:** right-click any GIF in a chat → **Save GIF**; saved GIFs are in the
  **GIFs** tab of the emoji panel. To also search GIFs, get a free Tenor API key
  (https://developers.google.com/tenor) and set `TENOR_API_KEY` in `.env`.
- **Locations** are drawn with OpenStreetMap tiles, loaded by each viewer's
  browser from `tile.openstreetmap.org`. Live locations update while the
  sender has Chatgram open.

## Bots

Chatgram has a Telegram-compatible Bot API.

1. **Settings → My Bots** opens **BotFather**. Send `/newbot`, choose a name
   and a username ending in `bot`. BotFather replies with a token.
   `/setcommands`, `/setdescription`, `/token` (new token) and `/deletebot`
   manage your bots.
2. Run a bot with that token. A ready example (Python, no extra packages):

   ```bash
   BOT_TOKEN=123:abc CHATGRAM_URL=http://localhost:8000 python3 examples/echo_bot.py
   ```

   It replies to `/start` with buttons, repeats messages and counts likes.
3. Find the bot by its username in the search and press **Start**.

The API lives at `/api/bot<token>/<method>` and accepts the usual Telegram
parameters as JSON, form or query string: `getMe`, `getUpdates` (long
polling with `offset`/`timeout`), `sendMessage` (with `reply_markup`
inline keyboards), `sendPhoto`/`sendDocument`/`sendVideo`/`sendAudio`/`sendVoice`
(multipart upload), `editMessageText`, `editMessageReplyMarkup`,
`deleteMessage`, `answerCallbackQuery`, `sendChatAction`, `getChat`,
`leaveChat`, `setMyCommands`/`getMyCommands`, `setMyDescription`,
`setWebhook`/`deleteWebhook`/`getWebhookInfo`.

Libraries that allow a custom server work too, for example
python-telegram-bot: `Application.builder().token(TOKEN).base_url("http://localhost:8000/api/bot")`.

In groups a bot only receives commands, messages that mention it and replies
to its messages (Telegram's privacy mode). Webhooks to private network
addresses are refused unless `BOT_WEBHOOK_ALLOW_PRIVATE=true`.

## Logging in (phone codes)

There is no SMS gateway built in. When you request a code it is:

- shown on the login screen while `DEV_SHOW_CODE=true` (default in `.env.example`, meant for personal/local use);
- printed in the backend log: `docker compose logs backend | grep "SMS to"`;
- pushed to the Chatgram app on your other logged-in devices (like Telegram does).

### Log in by QR code

On a computer the login screen shows a QR code. On your phone (already logged in to Chatgram) either
point the camera app at it, or open **Settings → Active Sessions → Link Desktop Device**, then
confirm. The QR contains a link to the address the computer opened, so for a phone to reach it open
Chatgram on the computer by its **network address** (e.g. `http://192.168.1.10:3000`), not `localhost`.

For real SMS implement `SmsProvider.send` in `backend/app/services/sms.py` for your gateway
(Eskiz.uz, Twilio, …), set `SMS_PROVIDER` and turn `DEV_SHOW_CODE` off.

## Calls

Calls are peer-to-peer WebRTC; the server only relays the offer / answer / ICE candidates over
the WebSocket and stores the call history. Two things to know:

- Browsers only allow the microphone and camera on **HTTPS or `localhost`**. On the computer
  running Docker, `http://localhost:3000` works. A phone opening `http://192.168.x.x:3000` cannot
  use calls or voice messages; put the app behind HTTPS (for example a Caddy / nginx reverse proxy
  with a certificate, or a tunnel such as Cloudflare Tunnel / ngrok).
- Calls on the same network, or between most home connections, work with the default public STUN
  server. Behind strict NATs (some mobile networks, corporate Wi-Fi) you need a **TURN** server
  (e.g. coturn). Set it in `.env`:

  ```
  ICE_SERVERS=[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:turn.example.com:3478","username":"user","credential":"pass"}]
  ```

An unanswered call stops ringing after `CALL_RING_TIMEOUT_SECONDS` (default 45) and shows as missed.

## Tests

```bash
cd backend
pytest
```

The tests use a temporary SQLite database and cover auth (register, login, refresh rotation,
logout, validation), messaging (permissions, pagination, reply/edit/delete, search, uploads,
groups) and WebSocket events.

## WebSocket protocol

Connect to `/ws?token=<access_token>`. Every message is JSON `{"type": "...", "data": {...}}`.

| Direction | type | data |
|-----------|------|------|
| client → server | `typing` | `{chat_id}` |
| client → server | `ping` | `{}` → server answers `pong` |
| server → client | `message_new`, `message_edited` | `{message}` |
| server → client | `message_deleted` | `{chat_id, message_id}` |
| server → client | `messages_read` | `{chat_id, user_id, last_read_message_id, unread_count}` |
| server → client | `typing` | `{chat_id, user_id, display_name}` |
| server → client | `user_online`, `user_offline` | `{user_id, is_online, last_seen_at}` |
| server → client | `user_updated` | user object |
| server → client | `chat_created`, `chat_updated` | chat object |
| server → client | `chat_removed` | `{chat_id}` |
| client → server | `call_start` | `{chat_id, video}` |
| client → server | `call_accept`, `call_decline`, `call_hangup` | `{call_id}` |
| client → server | `call_signal` | `{call_id, signal}` (SDP offer/answer or ICE candidate) |
| server → client | `story_new`, `story_deleted` | `{user_id, story_id}` |
| server → client | `story_views` | `{story_id, views_count}` (to the author) |
| client → server | `gc_join`, `gc_leave`, `gc_signal`, `gc_update` | group calls: `{chat_id, ...}` |
| server → client | `gc_state`, `gc_joined`, `gc_peer_joined`, `gc_peer_left`, `gc_peer_updated`, `gc_signal` | group call room events |
| server → client | `call_ringing` (caller), `call_incoming` (callee) | `{call, peer}` |
| server → client | `call_accepted` | `{call}` |
| server → client | `call_signal` | `{call_id, data}` |
| server → client | `call_ended` | `{call, reason}` — `hangup`, `declined`, `busy`, `no_answer`, `missed`, `disconnected`, … |

An invalid or expired token closes the socket with code `4401`; the client refreshes its token
and reconnects automatically (with exponential backoff for network errors).

## Notes

- The WebSocket and call registries are in memory, so run the backend with **one worker**. To scale out,
  publish events through Redis pub/sub.
- Uploaded files are served from `/uploads` with random names. To move to S3, implement the
  `Storage` protocol in `backend/app/services/storage.py` and return it from `get_storage()`.
- Secrets live only in `.env` (ignored by git); `.env.example` documents every variable.
