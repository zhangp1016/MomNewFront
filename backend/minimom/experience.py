"""Optional local training factory, served from a different database and URL/cookie scope."""

import json
import logging
import sqlite3
from contextlib import closing
from pathlib import Path

from fastapi import Request
from fastapi.responses import Response
from pydantic import SecretStr
from sqlalchemy.engine import make_url

from .config import API, BACKEND, LOCAL_DB, Settings
from .factory.accounts import Credentials, enter
from .factory.fields import Input, Name, ensure

DIRECTORY = BACKEND / ".local" / "experience"
APPLICATION_ID = 0x4D4F4D54
SITE = "/experience"
PROFILES = {
    "admin": "体验管理员 · 全部业务",
    "plan": "计划员 · 接单、派工与交付",
    "tech": "工艺员 · 图纸与工艺",
    "turn": "车工 · 车削工位",
    "mill": "铣工 · 铣削工位",
    "qa": "质检员 · 首件与终检",
}


class Profile(Input):
    profile: Name


class ExperienceSettings(Settings):
    @property
    def cookie(self):
        return super().cookie + "_experience"

    @property
    def cookie_path(self):
        return SITE + API


def local_copy(directory: Path, origin: str, *, ui=None):
    path = directory / "experience.sqlite3"
    return ExperienceSettings(
        environment="local",
        public_origin=origin,
        database_url=SecretStr("sqlite+aiosqlite:///" + str(path.resolve())),
        serve_ui=ui is not None,
        ui_build=ui or BACKEND.parent / "dist-api",
        experience_directory=None,
        backup_directory=None,
        mdc_directory=None,
        ai_mode="off",
        ai_url="",
        ai_key=SecretStr(""),
        ai_model="",
        ai_allow_external=False,
    )


def mount(parent, create):
    settings = parent.state.settings
    if settings.environment != "local" or not settings.serve_ui or isinstance(settings, ExperienceSettings):
        return
    directory = settings.experience_directory
    raw = settings.database_url.get_secret_value()
    if directory is None and raw == LOCAL_DB:
        directory = DIRECTORY
    if not directory or not (directory / "profiles.json").is_file():
        return
    path = directory / "experience.sqlite3"
    creds = directory / "profiles.json"
    try:
        # A copied profile file alone must never turn a business DB into a training DB.
        url = make_url(raw)
        if (
            directory.is_symlink()
            or path.is_symlink()
            or creds.is_symlink()
            or not path.is_file()
            or creds.stat().st_mode & 0o077
            or url.drivername != "sqlite+aiosqlite"
            or not url.database
            or Path(url.database).resolve() == path.resolve()
            or (Path(url.database).exists() and path.samefile(url.database))
        ):
            raise ValueError()
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as reader:
            if reader.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID or reader.execute(
                "SELECT version_num FROM alembic_version"
            ).fetchall() != [(parent.state.database.head,)]:
                raise ValueError()
        profiles = {
            k: SecretStr(v)
            for k, v in json.loads(creds.read_text(encoding="utf-8")).items()
            if k in PROFILES and isinstance(v, str) and len(v) >= 16
        }
        if set(profiles) != set(PROFILES):
            raise ValueError()
    except (ValueError, TypeError, AttributeError, OSError, sqlite3.Error):
        logging.getLogger("minimom.experience").error(
            "Training factory disabled. Verify its isolated installation."
        )
        return
    child = create(local_copy(directory, settings.public_origin, ui=settings.ui_build))
    parent.state.experience_app = child
    child.state.training = True

    @child.get(API + "/experience", include_in_schema=False)
    async def profiles_list():
        return {"profiles": PROFILES}

    @child.post(API + "/account/experience", status_code=204, include_in_schema=False)
    async def training_login(request: Request, data: Profile) -> Response:
        ensure(data.profile in profiles, "credentials_rejected", 401)
        return await enter(
            request, Credentials(workshop="main", login=data.profile, password=profiles[data.profile])
        )

    parent.mount(SITE, child, name="experience")
