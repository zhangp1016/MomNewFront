"""Local service and identity administration. Use python -m minimom --help."""

import argparse
import asyncio
import json
import logging
import os
import re
import sqlite3
from getpass import getpass
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import uvicorn
from pydantic import ValidationError
from sqlalchemy import delete, select
from sqlalchemy.exc import SQLAlchemyError

from .app import create_app, create_preview
from .config import Settings
from .db import Database
from .errors import Problem
from .factory.accounts import Setup, initialize
from .identity.service import issue_ticket, log_event
from .identity.tables import LoginSession, LoginTicket, Membership, Person, Workshop, key, now
from .modules import GRANTS
from .snapshot import SnapshotError, snapshot


def identifier(value: str) -> str:
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}", value):
        raise argparse.ArgumentTypeError("Expected a stable identifier")
    return value


def name(value: str) -> str:
    if not value.strip() or len(value) > 120:
        raise argparse.ArgumentTypeError("Expected a name of up to 120 characters")
    return value.strip()


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m minimom")
    actions = parser.add_subparsers(dest="command", required=True)
    for cmd in ("serve", "preview"):
        serve = actions.add_parser(
            cmd, help="start the service" if cmd == "serve" else "isolated contract preview"
        )
        serve.add_argument("--web", action="store_true", help="serve the dist-api build on the same origin")
        serve.add_argument("--port", type=int, default=8101 if cmd == "preview" else 8100)
    actions.add_parser("migrate", help="upgrade the configured database to head")
    actions.add_parser("verify", help="verify business quantities and print read-only release checks")
    preflight = actions.add_parser("preflight", help="read-only checks for a production pilot")
    preflight.add_argument("--fresh", action="store_true", help="require an initialized schema without data")
    monitor = actions.add_parser("ops-check", help="check disk, backup age, public TLS and readiness")
    monitor.add_argument("--directory", type=Path, required=True)
    monitor.add_argument("--age-hours", type=int, default=36)
    monitor.add_argument("--min-free-gib", type=int, default=2)
    monitor.add_argument("--certificate-days", type=int, default=21)
    dump = actions.add_parser("pg-backup", help="back up a dedicated PostgreSQL database")
    dump.add_argument("--output", type=Path, required=True)
    recover = actions.add_parser(
        "pg-restore", help="restore a trusted backup into a new empty PostgreSQL database"
    )
    recover.add_argument("--input", type=Path, required=True)
    recover.add_argument("--target", required=True)
    recover.add_argument("--sha256", required=True)
    daily = actions.add_parser("backup-daily", help="create or verify today’s local snapshot, then rotate")
    daily.add_argument("--directory", type=Path, required=True)
    daily.add_argument("--days", type=int, default=14)
    backup = actions.add_parser("backup", help="verify and copy a local SQLite database to a new file")
    backup.add_argument("--output", type=Path, required=True)
    restore = actions.add_parser("restore", help="restore into a new, unused SQLite database path")
    restore.add_argument("--input", type=Path, required=True)
    for cmd in (backup, restore):
        versions = cmd.add_mutually_exclusive_group()
        versions.add_argument(
            "--from-types", action="store_true", help="verify a 0020_types database before migration"
        )
        versions.add_argument(
            "--from-equipment", action="store_true", help="verify a 0019_equipment database before migration"
        )
        versions.add_argument(
            "--from-numbering", action="store_true", help="verify a 0018_numbering database before migration"
        )
        versions.add_argument(
            "--from-service", action="store_true", help="verify a 0017_service database before migration"
        )
        versions.add_argument(
            "--from-v09968", action="store_true", help="verify a 0016_commission database before migration"
        )
        versions.add_argument(
            "--from-v09955", action="store_true", help="verify a V0.99.40–V0.99.57 database before migration"
        )
        versions.add_argument(
            "--from-v09939", action="store_true", help="verify a V0.99.35–V0.99.39 database before migration"
        )
        versions.add_argument(
            "--from-v09934", action="store_true", help="verify a V0.99.20–V0.99.34 database before migration"
        )
        versions.add_argument(
            "--from-v09919", action="store_true", help="verify a V0.99.10–V0.99.19 database before migration"
        )
        versions.add_argument(
            "--from-v0999", action="store_true", help="verify a V0.99.4–V0.99.9 database before migration"
        )
        versions.add_argument(
            "--from-v0991", action="store_true", help="verify a V0.99.1 database before migration"
        )
        versions.add_argument(
            "--from-v099", action="store_true", help="verify a V0.99.0 database before migration"
        )
        versions.add_argument(
            "--from-v090", action="store_true", help="verify a V0.87–V0.90 database before migration"
        )
        versions.add_argument(
            "--from-v080", action="store_true", help="verify a V0.80 database before migration"
        )
        versions.add_argument(
            "--from-v086", action="store_true", help="verify a V0.86 database before migration"
        )
    setup = actions.add_parser("init-workshop", help="initialize a factory, first workshop and administrator")
    setup.add_argument("--workshop", type=identifier, required=True, help="stable factory ID (v1 namespace)")
    setup.add_argument("--factory-name", type=name, help="factory name, defaults to the first workshop name")
    setup.add_argument("--workshop-name", type=name, required=True, help="first workshop name")
    setup.add_argument("--login", type=identifier, default="admin")
    setup.add_argument("--name", type=name, default="管理员")
    setup.add_argument(
        "--use-existing", action="store_true", help="use a matching legacy identity-only workshop"
    )
    actions.add_parser("prune", help="remove expired sessions and tickets")
    for cmd in ("create-member", "ticket", "revoke"):
        admin = actions.add_parser(cmd)
        admin.add_argument("--user", type=identifier, required=True)
        admin.add_argument("--workshop", type=identifier, required=True)
        if cmd == "create-member":
            admin.add_argument("--name", type=name, required=True)
            admin.add_argument("--workshop-name", type=name, required=True)
            admin.add_argument("--timezone", default="Asia/Shanghai")
            admin.add_argument("--grant", action="append", choices=sorted(GRANTS), default=[])
            scope = admin.add_mutually_exclusive_group()
            scope.add_argument("--station", action="append", type=identifier, default=[])
            scope.add_argument("--all-stations", action="store_true")
            admin.add_argument("--file", action="append", type=identifier, default=[])
    return parser.parse_args()


async def administer(args: argparse.Namespace, db: Database) -> str:
    if args.command in {"pg-backup", "pg-restore", "ops-check"}:
        from .operations import monitor_site
        from .pilot_db import backup_pg, restore_pg

        try:
            if args.command == "pg-backup":
                report = await backup_pg(db, args.output)
            elif args.command == "pg-restore":
                report = await restore_pg(db, args.input, args.sha256, args.target)
            else:
                report = await monitor_site(db, args)
        except ValueError as exc:
            raise SystemExit(str(exc)) from None
        output = json.dumps(report, ensure_ascii=False)
        if not report["ok"]:
            raise SystemExit(output)
        return output
    if args.command == "preflight":
        from .operations import preflight

        report = await preflight(db, fresh=args.fresh)
        output = json.dumps(report, ensure_ascii=False)
        if not report["ok"]:
            raise SystemExit(output)
        return output
    if args.command == "verify":
        from .release import inspect_database

        try:
            report = await inspect_database(db)
        except ValueError as exc:
            raise SystemExit(str(exc)) from None
        encoded = json.dumps(report, ensure_ascii=False)
        if not report["ok"]:
            raise SystemExit(encoded)
        return encoded
    if args.command in {"backup", "restore", "backup-daily"}:
        restoring = args.command == "restore"
        try:
            if args.command == "backup-daily":
                from .rotation import rotate

                return await asyncio.to_thread(rotate, db, args.directory, args.days)
            path = args.input if restoring else args.output
            return await asyncio.to_thread(
                snapshot,
                db,
                path,
                restore=restoring,
                from_v080=getattr(args, "from_v080", False),
                from_v086=getattr(args, "from_v086", False),
                from_v090=getattr(args, "from_v090", False),
                from_v099=getattr(args, "from_v099", False),
                from_v0991=getattr(args, "from_v0991", False),
                from_v0999=getattr(args, "from_v0999", False),
                from_v09919=getattr(args, "from_v09919", False),
                from_v09934=getattr(args, "from_v09934", False),
                from_v09955=getattr(args, "from_v09955", False),
                from_v09968=getattr(args, "from_v09968", False),
                from_service=getattr(args, "from_service", False),
                from_numbering=getattr(args, "from_numbering", False),
                from_equipment=getattr(args, "from_equipment", False),
                from_types=getattr(args, "from_types", False),
                from_v09939=getattr(args, "from_v09939", False),
            )
        except SnapshotError as error:
            raise SystemExit(str(error)) from None
        except sqlite3.Error:
            raise SystemExit(
                "Cannot verify or copy the SQLite database. Destination not published."
            ) from None
    if args.command == "migrate":
        await db.migrate()
        return f"Schema ready at {db.head}."
    if not await db.ready():
        raise SystemExit("Database not ready. Run python -m minimom migrate.")
    request_id = "cli-" + key()
    async with db.transaction() as session:
        if args.command == "init-workshop":
            password = getpass("Administrator password (10–128 characters): ")
            if getpass("Repeat password: ") != password:
                raise SystemExit("Passwords differ.")
            try:
                data = Setup(
                    workshop=args.workshop,
                    factoryName=getattr(args, "factory_name", None),
                    name=args.workshop_name,
                    manager=args.name,
                    login=args.login,
                    password=password,
                )
            except ValidationError:
                raise SystemExit("Check the workshop ID, login and password length.") from None
            await initialize(session, data, request_id, adopt=args.use_existing)
            return "Workshop and administrator created."
        if args.command == "prune":
            for table in (LoginSession, LoginTicket):
                await session.execute(delete(table).where(table.expires_at <= now()))
            return "Expired sessions and tickets removed."
        member = await session.scalar(
            select(Membership).where(
                Membership.person_id == args.user, Membership.workshop_id == args.workshop
            )
        )
        if args.command == "create-member":
            if member:
                raise SystemExit("Membership already exists. Nothing changed.")
            try:
                ZoneInfo(args.timezone)
            except (ZoneInfoNotFoundError, ValueError):
                raise SystemExit("Invalid IANA time zone.") from None
            if len(args.timezone) > 80:
                raise SystemExit("Invalid time zone length.")
            person = await session.get(Person, args.user)
            shop = await session.get(Workshop, args.workshop)
            if person and person.name != args.name:
                raise SystemExit("Existing person has a different name.")
            if shop and (shop.name != args.workshop_name or shop.timezone != args.timezone):
                raise SystemExit("Existing workshop has a different name or time zone.")
            if not person:
                session.add(Person(id=args.user, name=args.name))
            if not shop:
                session.add(Workshop(id=args.workshop, name=args.workshop_name, timezone=args.timezone))
            await session.flush()
            member = Membership(
                person_id=args.user,
                workshop_id=args.workshop,
                grants=sorted(set(args.grant)),
                station_ids=None if args.all_stations else sorted(set(args.station)),
                file_ids=sorted(set(args.file)),
            )
            session.add(member)
            log_event(session, request_id, "membership.created", member)
            return "Membership created."
        if not member:
            raise SystemExit("Unknown membership.")
        if args.command == "ticket":
            return await issue_ticket(session, member, db.settings.ticket_minutes * 60, request_id)
        for table in (LoginSession, LoginTicket):
            await session.execute(delete(table).where(table.membership_id == member.id))
        log_event(session, request_id, "credentials.revoked", member)
        return "Active sessions and outstanding tickets revoked."


async def run_command(args: argparse.Namespace) -> None:
    try:
        db = Database(Settings())
    except ValidationError:
        raise SystemExit("Invalid deployment settings. Check environment, origin and database.") from None
    try:
        print(await administer(args, db))
    except (OSError, SQLAlchemyError, Problem) as error:
        raise SystemExit(
            f"Command failed ({type(error).__name__}). Check settings and migration state."
        ) from None
    finally:
        await db.close()


def main() -> None:
    os.umask(0o077)
    args = arguments()
    if args.command not in {"serve", "preview"}:
        asyncio.run(run_command(args))
        return
    if not 1 <= args.port <= 65535:
        raise SystemExit("Invalid port.")
    if args.command == "preview":
        from .config import ROOT

        if (ROOT / "pilot-release.json").exists():
            raise SystemExit("Preview is unavailable in a pilot release.")
        app = create_preview(args.port, web=args.web)
    else:
        settings = Settings()
        if settings.environment == "local" and urlsplit(settings.public_origin).port != args.port:
            raise SystemExit("MINIMOM_PUBLIC_ORIGIN and --port must match in local mode.")
        app = create_app(settings.model_copy(update={"serve_ui": args.web or settings.serve_ui}))
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=args.port,
        access_log=False,
        server_header=False,
        proxy_headers=False,
        log_level="info",
    )


if __name__ == "__main__":
    main()
