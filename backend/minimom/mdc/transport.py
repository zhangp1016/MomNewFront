"""Local, opt-in machine credentials. Never downgrade a configured secure connection."""

import json
import os
import ssl
from datetime import UTC, datetime
from stat import S_ISDIR, S_ISREG
from urllib.parse import urlsplit

from cryptography import x509


def protected(path, *, directory=False):
    st = path.lstat()
    kind = S_ISDIR if directory else S_ISREG
    if not kind(st.st_mode) or (os.name == "posix" and (st.st_uid != os.geteuid() or st.st_mode & 0o077)):
        raise ValueError("Only the collector may access local credentials")
    return path


def folder(site):
    if not site.authRef or not site._configuration or site.simulated:
        raise ValueError("Missing private configuration")
    root = protected(site._configuration / "secure", directory=True)
    return protected(root / site.authRef, directory=True)


def account(path):
    credentials = path / "user.json"
    if not credentials.exists() and not credentials.is_symlink():
        return None
    raw = json.loads(protected(credentials).read_text(encoding="utf-8"))
    if (
        not isinstance(raw, dict)
        or set(raw) != {"username", "password"}
        or any(not isinstance(s, str) or not s or not s.isprintable() for s in raw.values())
        or ":" in raw["username"]
    ):
        raise ValueError("Invalid local account")
    return raw["username"], raw["password"]


def https_options(site):
    if not site.authRef:
        return {}
    if urlsplit(site.endpoint).scheme != "https":
        raise ValueError("Authenticated agents must use HTTPS")
    path = folder(site)
    tls = ssl.create_default_context(cafile=protected(path / "ca.pem"))
    cert, key = path / "client.pem", path / "client-key.pem"
    if any(p.exists() or p.is_symlink() for p in (cert, key)):
        tls.load_cert_chain(protected(cert), protected(key), password=lambda: "")
    return {"verify": tls, "auth": account(path)}


def ua_options(site):
    """Pin the exact server application certificate from the commissioned machine."""
    path = folder(site)
    server, client, key = [protected(path / name) for name in ("server.der", "client.der", "client-key.pem")]
    now = datetime.now(UTC)
    uris = []
    for file in (server, client):
        cert = x509.load_der_x509_certificate(file.read_bytes())
        if not cert.not_valid_before_utc <= now <= cert.not_valid_after_utc:
            raise ValueError("Certificate outside its validity period")
        san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        names = san.get_values_for_type(x509.UniformResourceIdentifier)
        if len(names) != 1 or not names[0]:
            raise ValueError("Expected one application URI")
        uris.append(names[0])
        if file == server:
            host = urlsplit(site.endpoint).hostname
            hosts = {n.lower() for n in san.get_values_for_type(x509.DNSName)}
            hosts.update(str(n) for n in san.get_values_for_type(x509.IPAddress))
            if host not in hosts:
                raise ValueError("Server certificate hostname mismatch")
    return uris, client, key, server, account(path)


async def secure_ua(client, site):
    import asyncio

    from asyncua import ua
    from asyncua.crypto.security_policies import SecurityPolicyBasic256Sha256

    uris, certificate, key, server, login = await asyncio.to_thread(ua_options, site)
    client.application_uri = uris[1]

    async def verify_uri(cert, application):
        if application.ApplicationUri != uris[0]:
            raise ua.UaError("Server application URI mismatch")

    client.certificate_validator = verify_uri
    await client.set_security(
        SecurityPolicyBasic256Sha256,
        certificate=certificate,
        private_key=key,
        server_certificate=str(server),
        mode=ua.MessageSecurityMode.SignAndEncrypt,
    )
    if login:
        client.set_user(login[0])
        client.set_password(login[1])
