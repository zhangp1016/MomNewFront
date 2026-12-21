"""Disposable loopback peers only. Exercise the real encrypted read paths."""

import asyncio
import json
import socket
import ssl
from datetime import UTC, datetime, timedelta
from ipaddress import ip_address

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from pydantic import ValidationError

from minimom.mdc.collector import test_input as probe_input
from minimom.mdc.profiles import Source, registry
from minimom.mdc.transport import https_options, ua_options


def identities(root, name, *, expired=False):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.now(UTC)
    subject = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, name)])
    cert = (
        x509.CertificateBuilder()
        .issuer_name(subject)
        .subject_name(subject)
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(days=2))
        .not_valid_after(now + timedelta(days=-1 if expired else 1))
        .public_key(key.public_key())
        .add_extension(
            x509.SubjectAlternativeName(
                [
                    x509.DNSName(socket.gethostname()),
                    x509.IPAddress(ip_address("127.0.0.1")),
                    x509.UniformResourceIdentifier("urn:pilot:" + name),
                ]
            ),
            critical=False,
        )
        .sign(key, hashes.SHA256())
    )
    for suffix, content in (
        (".der", cert.public_bytes(serialization.Encoding.DER)),
        (".pem", cert.public_bytes(serialization.Encoding.PEM)),
        (
            "-key.pem",
            key.private_bytes(
                serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
            ),
        ),
    ):
        path = root / (name + suffix)
        path.write_bytes(content)
        path.chmod(0o600)


def setup(root, protocol, port):
    path = root / "secure"
    path.mkdir(mode=0o700)
    path = path / "pilot"
    path.mkdir(mode=0o700)
    ua = protocol == "opcua"
    data = dict(
        factory="test",
        channel="chan",
        station="st",
        asset="asset",
        name="site",
        protocol=protocol,
        profile="trial",
        authRef="pilot",
        period=0.25,
        endpoint=f"{'opc.tcp' if ua else 'https'}://127.0.0.1:{port}/",
        namespace="urn:test" if ua else "",
        points={"state": "run", "powerKw": "power"},
        scale={"powerKw": 0.001},
    )
    (root / "sources.json").write_text(json.dumps([data]))
    return registry(root)["chan"], path


def test_no_plain_credentials_and_no_unsafe_files(tmp_path):
    site, path = setup(tmp_path, "opcua", 4840)
    with pytest.raises(ValidationError):
        Source.model_validate({**site.model_dump(), "protocol": "mtconnect", "endpoint": "http://127.0.0.1/"})
    with pytest.raises(ValidationError):
        Source.model_validate({**site.model_dump(), "authRef": "../unsafe"})
    identities(path, "client")
    identities(path, "server", expired=True)
    with pytest.raises(ValueError, match="validity"):
        ua_options(site)
    identities(path, "server")
    with pytest.raises(ValueError, match="hostname"):
        ua_options(site.model_copy(update={"endpoint": "opc.tcp://other.invalid"}))
    key = path / "client-key.pem"
    key.chmod(0o640)
    with pytest.raises(ValueError, match="access"):
        ua_options(site)
    key.rename(path / "key")
    key.symlink_to(path / "key")
    with pytest.raises(ValueError, match="access"):
        ua_options(site)
    assert "pilot" not in json.dumps(site.public())
    assert site.mapping != site.model_copy(update={"scale": {}}).mapping


async def test_secure_ua_pins_server_and_reads(tmp_path):
    asyncua = pytest.importorskip("asyncua")
    ua = asyncua.ua
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    site, path = setup(tmp_path, "opcua", port)
    identities(path, "server")
    identities(path, "client")
    server = asyncua.Server()
    await server.init()
    await server.set_application_uri("urn:pilot:server")
    server.set_endpoint(site.endpoint)
    server.set_security_policy([ua.SecurityPolicyType.Basic256Sha256_SignAndEncrypt])
    await server.load_certificate(path / "server.der")
    await server.load_private_key(path / "server-key.pem")
    ns = await server.register_namespace(site.namespace)
    await server.nodes.objects.add_variable(ua.NodeId("run", ns), "run", "ACTIVE")
    await server.nodes.objects.add_variable(ua.NodeId("power", ns), "power", 3500)
    async with server:
        records = []
        ok, detail = await probe_input(site, records)
        assert ok, detail
        assert len(records) == 2 and records[1]["points"][1]["value"] == 3.5
        identities(path, "server")
        ok, detail = await probe_input(site)
        assert not ok and site.endpoint not in detail


async def test_mtconnect_agent_over_https(tmp_path):
    pytest.importorskip("defusedxml")
    paths = []

    async def serve(reader, writer):
        try:
            head = await reader.readuntil(b"\r\n\r\n")
            assert b"Authorization: Basic " in head
            method, path = head.split()[:2]
            paths.append((method, path.split(b"?")[0]))
            body = (
                '<Device name="m"><DataItem id="run"/><DataItem id="power"/></Device>'
                if path == b"/probe"
                else '<Execution dataItemId="run" sequence="1">ACTIVE</Execution>'
                '<Power dataItemId="power" sequence="2">3000</Power>'
            )
            xml = (
                '<MTConnect><Header instanceId="1" nextSequence="3" firstSequence="1"/>'
                + body
                + "</MTConnect>"
            ).encode()
            writer.write(
                f"HTTP/1.1 200 OK\r\nContent-Length: {len(xml)}\r\nConnection: close\r\n\r\n".encode() + xml
            )
            await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        site, path = setup(tmp_path, "mtconnect", sock.getsockname()[1])
        identities(path, "server")
        cert = path / "server.pem"
        (path / "ca.pem").write_bytes(cert.read_bytes())
        (path / "ca.pem").chmod(0o600)
        (path / "user.json").write_text(json.dumps({"username": "readonly", "password": "local-sample"}))
        (path / "user.json").chmod(0o600)
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(cert, path / "server-key.pem")
        async with await asyncio.start_server(serve, sock=sock, ssl=tls):
            ok, detail = await probe_input(site)
            assert ok, detail
            assert paths == [(b"GET", b"/probe"), (b"GET", b"/current"), (b"GET", b"/sample")]
            assert https_options(site)["verify"].check_hostname
            identities(path, "other")
            (path / "ca.pem").write_bytes((path / "other.pem").read_bytes())
            assert not (await probe_input(site))[0]
