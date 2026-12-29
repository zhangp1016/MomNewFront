from ipaddress import ip_address, ip_network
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
LAN_NETWORKS = tuple(ip_network(cidr) for cidr in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MINIMOM_", hide_input_in_errors=True, frozen=True)

    environment: Literal["local", "production", "lan_trial"] = "local"
    public_origin: str = "http://localhost:8100"
    database_url: SecretStr = SecretStr(LOCAL_DB)
    session_minutes: int = Field(default=480, ge=5, le=1440)
    display_session_minutes: int | None = Field(default=None, ge=5, le=1440)
    ticket_minutes: int = Field(default=5, ge=1, le=15)
    ai_mode: Literal["off", "intranet", "deepseek"] = "off"
    ai_url: str = ""
    ai_model: str = Field(default="", max_length=120, pattern=r"^[a-zA-Z0-9._:/-]*$")
    ai_key: SecretStr = SecretStr("")
    ai_allow_external: bool = False
    ai_master_key: SecretStr = SecretStr("")
    ai_factory_id: str = ""
    ai_intranet_urls: tuple[str, ...] = ("http://127.0.0.1:11434/v1/chat/completions",)
    ai_timeout: float = Field(default=3.5, ge=0.1, le=4.5)
    ai_per_minute: int = Field(default=6, ge=1, le=60)
    ai_daily: int = Field(default=200, ge=1, le=10000)
    serve_ui: bool = False
    ui_build: Path = ROOT / "dist-api"
    mdc_directory: Path | None = None
    trial_simulator_port: int | None = Field(default=None, ge=1024, le=65535)
    experience_directory: Path | None = None
    backup_directory: Path | None = None
    backup_days: int = Field(default=14, ge=2, le=365)

    @property
    def trial_simulator_origin(self) -> str | None:
        if self.environment == "lan_trial" and self.trial_simulator_port is not None:
            return f"http://127.0.0.1:{self.trial_simulator_port}"
        return None

    @property
    def local_lab(self) -> Path | None:
        # Only a commissioned local workspace can expose simulation controls.
        if self.environment != "local":
            return None
        if self.mdc_directory is not None:
            return self.mdc_directory
        default = BACKEND / ".local" / "mdc"
        if self.database_url.get_secret_value() == LOCAL_DB and (default / "sources.json").is_file():
            return default
        return None

    @model_validator(mode="after")
    def validate_site(self):
        if (ROOT / "pilot-release.json").exists() and (
            self.environment == "local" or self.experience_directory or self.mdc_directory
        ):
            raise ValueError("Pilot release requires a deployed site without a local lab")
        site = urlsplit(self.public_origin)
        if self.trial_simulator_port is not None and (
            self.environment != "lan_trial" or self.trial_simulator_port == site.port
        ):
            raise ValueError("Simulator intake requires a separate LAN trial loopback port")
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
        elif self.environment == "lan_trial":
            # One exact RFC 1918 origin. Never widen the production or local allowlists.
            address = ip_address(site.hostname)
            if (
                site.scheme != "http"
                or not any(address in network for network in LAN_NETWORKS)
                or database.drivername != "postgresql+asyncpg"
                or not database.database
                or self.experience_directory
                or self.mdc_directory
                or self.ai_mode != "off"
                or self.ai_allow_external
            ):
                raise ValueError("LAN trial requires a private HTTP IPv4 origin, PostgreSQL and AI off")
        elif site.hostname not in LOOPBACK:
            raise ValueError("Local mode is loopback only")
        if self.backup_directory is not None and (
            database.drivername != "sqlite+aiosqlite" or not self.backup_directory.is_absolute()
        ):
            raise ValueError("Daily file rotation requires an absolute directory and SQLite")
        self.validate_ai()
        for url in self.ai_intranet_urls:
            self.model_copy(
                update={"ai_mode": "intranet", "ai_url": url, "ai_model": "validate"}
            ).validate_ai()
        return self

    def validate_ai(self):
        if self.ai_mode == "off":
            return
        if not self.ai_model:
            raise ValueError("Configure MINIMOM_AI_MODEL for the selected service")
        if self.ai_mode == "deepseek":
            if not self.ai_allow_external or not self.ai_key.get_secret_value().strip() or self.ai_url:
                raise ValueError(
                    "DeepSeek requires explicit external approval, a key and the fixed vendor URL"
                )
            return
        url = urlsplit(self.ai_url)
        # No DNS fallback, URL credentials, redirects or request-selected hosts.
        if (
            not url.hostname
            or url.port == 0
            or url.username is not None
            or url.password is not None
            or url.query
            or url.fragment
            or "%" in self.ai_url
            or not self.ai_url.isascii()
            or url.path not in {"/v1/chat/completions", "/chat/completions"}
            or self.ai_url != f"{url.scheme}://{url.netloc}{url.path}"
        ):
            raise ValueError("Use a fixed intranet Chat Completions URL")
        ip = ip_address(url.hostname)
        private = any(
            ip in ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7")
        )
        if not (private or ip.is_loopback) or not (
            url.scheme == "https" or (ip.is_loopback and url.scheme == "http")
        ):
            raise ValueError("Use HTTPS on a private IP or a local loopback model service")

    @property
    def allowed_origins(self) -> set[str]:
        if self.environment != "local":
            return {self.public_origin}
        site = urlsplit(self.public_origin)
        suffix = f":{site.port}" if site.port else ""
        return {f"{site.scheme}://{host}{suffix}" for host in LOOPBACK}

    @property
    def secure(self) -> bool:
        return self.public_origin.startswith("https://")

    @property
    def cookie_path(self) -> str:
        return "/" if self.secure else API

    @property
    def cookie(self) -> str:
        if self.environment == "lan_trial":
            return f"minimom_trial_{urlsplit(self.public_origin).port or 80}"
        return "__Host-minimom" if self.secure else f"minimom_local_{urlsplit(self.public_origin).port or 80}"


def preview_settings(port: int, web: bool) -> Settings:
    # Explicit, isolated configuration. Never honor a service database URL here.
    return Settings(
        environment="local",
        public_origin=f"http://localhost:{port}",
        database_url=SecretStr("sqlite+aiosqlite:///:memory:"),
        serve_ui=web,
        session_minutes=240,
        backup_directory=None,
        experience_directory=None,
        ai_mode="off",
        ai_key=SecretStr(""),
        ai_allow_external=False,
        ai_url="",
        ai_model="",
        ticket_minutes=5,
    )
