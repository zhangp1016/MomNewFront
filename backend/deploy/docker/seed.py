"""One-time initialization for an empty, unpublished trial database.

Run in a disposable container. Credentials arrive on stdin. The optional
training kit is mounted only for this command and never included in the image.
"""

import asyncio
import json
import sys
from pathlib import Path

from pydantic import SecretStr
from sqlalchemy import delete

from minimom.app import create_app
from minimom.config import Settings
from minimom.experience import PROFILES
from minimom.factory.accounts import Setup, initialize
from minimom.identity.tables import LoginSession, key
from minimom.operations import preflight
from minimom.release import inspect_database


async def main(profiles, password):
    training = set(profiles) == set(PROFILES)
    if not training and set(profiles) != {"admin"}:
        raise ValueError("Unexpected set of initial accounts")
    settings = Settings(database_url=SecretStr(f"postgresql+asyncpg://minimom:{password}@db/minimom"))
    app = create_app(settings)
    db = app.state.database
    async with app.router.lifespan_context(app):
        if not (await preflight(db, fresh=True))["ok"]:
            raise ValueError("Refusing to initialize an unverified or nonempty site")
        if training:
            from experience.kit import open_kit
            from experience.orders import Scenarios

            class Training(Scenarios):
                async def signin(self, actor, **setup):
                    # Production never allows web-based account initialization.
                    if setup:
                        if actor != "admin":
                            raise ValueError("Unexpected initial account")
                        async with db.transaction() as session:
                            data = Setup(login=actor, password=profiles[actor], **setup)
                            await initialize(session, data, key())
                    return await super().signin(actor)

            async with Training(app, profiles, open_kit()) as demo:
                await demo.run()
                state = await demo.read()
                if len(state["areas"]) != 2 or len(state["orders"]) != 20:
                    raise ValueError("Unexpected training data")
            async with db.transaction() as session:
                await session.execute(delete(LoginSession))
        else:
            async with db.transaction() as session:
                await initialize(
                    session,
                    Setup(
                        login="admin",
                        password=profiles["admin"],
                        factoryName="MiniMOM 试用工厂",
                        name="一车间",
                        manager="管理员",
                    ),
                    key(),
                )
        print(json.dumps(await inspect_database(db)))
        if not (await preflight(db))["ok"]:
            raise ValueError("Trial data validation failed")


if __name__ == "__main__":
    asyncio.run(main(json.load(sys.stdin), Path("/run/secrets/app_password").read_text().strip()))
