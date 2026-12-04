from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    APP_NAME: str = "Chatgram"
    DEBUG: bool = False

    # Database: PostgreSQL in Docker, SQLite allowed for local development
    DATABASE_URL: str = "sqlite+aiosqlite:///./chatgram.db"

    # Security
    SECRET_KEY: str = "dev-only-insecure-secret-change-me"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    # Comma separated list of allowed origins
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000"

    # File storage
    UPLOAD_DIR: str = "uploads"
    MAX_UPLOAD_SIZE_MB: int = 20
    MAX_AVATAR_SIZE_MB: int = 5

    # Phone login codes
    LOGIN_CODE_LENGTH: int = 5
    LOGIN_CODE_TTL_SECONDS: int = 300
    LOGIN_CODE_RESEND_SECONDS: int = 60
    LOGIN_CODE_MAX_ATTEMPTS: int = 5
    LOGIN_CODES_PER_HOUR: int = 5
    SIGNUP_TOKEN_EXPIRE_MINUTES: int = 15
    QR_LOGIN_TTL_SECONDS: int = 60
    # "console" prints codes to the backend log. Add a real provider in app/services/sms.py
    SMS_PROVIDER: str = "console"
    # Return the login code in the API response (local/personal use only!)
    DEV_SHOW_CODE: bool = False

    # WebRTC ICE servers for calls (JSON list). Add a TURN server for calls across strict NATs, e.g.
    # [{"urls": "stun:stun.l.google.com:19302"}, {"urls": "turn:turn.example.com:3478", "username": "u", "credential": "p"}]
    ICE_SERVERS: str = '[{"urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"]}]'
    CALL_RING_TIMEOUT_SECONDS: int = 45
    GROUP_CALL_MAX: int = 8  # mesh WebRTC: everyone connects to everyone
    STORY_TTL_HOURS: int = 24
    # Link previews: fetch pages server-side (set false to turn off)
    LINK_PREVIEWS: bool = True
    # Translation: a LibreTranslate-compatible server, e.g. https://libretranslate.com (empty = off;
    # browsers with a built-in translator, like recent Chrome, translate without it)
    TRANSLATE_URL: str = ""
    TRANSLATE_API_KEY: str = ""
    MAX_STORY_SIZE_MB: int = 50
    STORY_CLEANUP: bool = True  # periodically delete expired stories
    # Bot webhooks to private/LAN addresses (e.g. a bot running on the same machine)
    BOT_WEBHOOK_ALLOW_PRIVATE: bool = False

    # Web Push (notifications when the app is closed). The key pair is generated into
    # VAPID_KEY_FILE on first use unless VAPID_PRIVATE_KEY (base64url, 32 bytes) is set.
    # GIF search (the GIF tab). Get a free key at https://developers.google.com/tenor
    TENOR_API_KEY: str = ""

    PUSH_ENABLED: bool = True
    VAPID_PRIVATE_KEY: str = ""
    VAPID_KEY_FILE: str = "data/vapid.json"
    VAPID_SUBJECT: str = "mailto:admin@chatgram.local"
    # Browsers' push services; the server only sends to these hosts (and their subdomains)
    PUSH_SERVICE_HOSTS: str = (
        "fcm.googleapis.com,android.googleapis.com,push.services.mozilla.com,"
        "notify.windows.com,push.apple.com"
    )

    # Create tables on startup without Alembic (handy for quick local runs)
    AUTO_CREATE_TABLES: bool = False

    @field_validator("DATABASE_URL")
    @classmethod
    def normalize_db_url(cls, v: str) -> str:
        # Accept plain postgres URLs and switch them to the async driver
        if v.startswith("postgres://"):
            v = "postgresql://" + v[len("postgres://"):]
        if v.startswith("postgresql://"):
            v = "postgresql+asyncpg://" + v[len("postgresql://"):]
        return v

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def max_upload_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def max_avatar_bytes(self) -> int:
        return self.MAX_AVATAR_SIZE_MB * 1024 * 1024


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
