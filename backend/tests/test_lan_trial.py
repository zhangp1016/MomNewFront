import pytest
from pydantic import SecretStr, ValidationError

from minimom.config import Settings
from minimom.identity.api import session_cookie

ORIGIN = "http://172.27.121.178:8443"
PG = SecretStr("postgresql+asyncpg://db/minimom")


def trial(**values):
    return Settings(**({"environment": "lan_trial", "public_origin": ORIGIN, "database_url": PG} | values))


def test_trial_origin_and_session_are_isolated():
    site = trial()
    assert site.allowed_origins == {ORIGIN}
    assert not site.secure
    assert site.local_lab is None
    cookie = session_cookie(site, "test", 100).headers["set-cookie"]
    assert cookie.startswith("minimom_trial_8443=")
    assert "HttpOnly" in cookie and "Path=/api/v1" in cookie
    assert "SameSite=strict" in cookie and "Secure" not in cookie
    production = trial(environment="production", public_origin="https://mom.invalid")
    assert production.secure and production.cookie == "__Host-minimom"


@pytest.mark.parametrize("environment", ["production", "local"])
def test_trial_http_is_never_implicit(environment):
    with pytest.raises(ValidationError):
        trial(environment=environment)


@pytest.mark.parametrize(
    "origin",
    [
        "http://0.0.0.0",
        "http://127.0.0.1",
        "http://172.32.0.1",
        "http://8.8.8.8",
        "http://169.254.1.1",
        "http://[::1]",
        "http://10.0.0.1.invalid",
        "https://192.168.0.2",
        "http://192.168.0.2/path",
    ],
)
def test_reject_non_trial_origins(origin):
    with pytest.raises(ValidationError):
        trial(public_origin=origin)


def test_trial_rejects_local_databases_and_external_models():
    with pytest.raises(ValidationError):
        trial(database_url=SecretStr("sqlite+aiosqlite:///:memory:"))
    with pytest.raises(ValidationError):
        trial(ai_allow_external=True)
