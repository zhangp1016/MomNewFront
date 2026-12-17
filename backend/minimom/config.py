from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
API = "/api/v1"
LOCAL_DB = f"sqlite+aiosqlite:///{BACKEND / '.local' / 'minimom.sqlite3'}"
LOOPBACK = {"127.0.0.1", "localhost"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MINIMOM_", hide_input_in_errors=True, frozen=True)

    environment: Literal["local", "production"] = "local"
    public_origin: str = "http://localhost:8100"
    database_url: SecretStr = SecretStr(LOCAL_DB)
    session_minutes: int = Field(default=480, ge=5, le=1440)
    ticket_minutes: int = Field(default=5, ge=1, le=15)
    serve_ui: bool = False
    ui_build: Path = ROOT / "dist-api"

    @model_validator(mode="after")
    def validate_site(self):
        site = urlsplit(self.public_origin)
        if (
            not site.hostname
            or site.scheme not in ("https", "http")
            or site.username is not None
            or site.password is not None
            or self.public_origin != f"{site.scheme}://{site.netloc}"
            or site.port == 0
            or not site.netloc.isascii()
            or "*" in site.netloc
        ):
            raise ValueError("MINIMOM_PUBLIC_ORIGIN must be an exact http(s) origin without a path")
        try:
            database = make_url(self.database_url.get_secret_value())
        except Exception:
            raise ValueError("Invalid MINIMOM_DATABASE_URL") from None
        if database.drivername not in {"postgresql+asyncpg", "sqlite+aiosqlite"}:
            raise ValueError("Use postgresql+asyncpg or sqlite+aiosqlite")
        if self.environment == "production":
            if site.scheme != "https" or database.drivername != "postgresql+asyncpg" or not database.database:
                raise ValueError("Production requires an HTTPS origin and a PostgreSQL database")
        elif site.hostname not in LOOPBACK:
            raise ValueError("Local mode is loopback only")
        return self

    @property
    def allowed_origins(self) -> set[str]:
        if self.environment == "production":
            return {self.public_origin}
        site = urlsplit(self.public_origin)
        suffix = f":{site.port}" if site.port else ""
        return {f"{site.scheme}://{host}{suffix}" for host in LOOPBACK}

    @property
    def secure(self) -> bool:
        return self.public_origin.startswith("https://")

    @property
    def cookie(self) -> str:
        return "__Host-minimom" if self.secure else f"minimom_local_{urlsplit(self.public_origin).port or 80}"


def preview_settings(port: int, web: bool) -> Settings:
    # Explicit, isolated configuration. Never honor a service database URL here.
    return Settings(
        environment="local",
        public_origin=f"http://localhost:{port}",
        database_url=SecretStr("sqlite+aiosqlite:///:memory:"),
        serve_ui=web,
        session_minutes=240,
        ticket_minutes=5,
    )
