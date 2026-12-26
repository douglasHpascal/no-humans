"""Local NIP-89 signer. Never deploy this program or its state with the static site."""

import argparse
import asyncio
import json
import os
from pathlib import Path
import secrets
import stat
from urllib.request import urlopen

from nostr_sdk import EncryptedSecretKey, Event, EventBuilder, Keys, Kind, Tag
import websockets


SITE = "https://no-humans.org/"
TEMPLATE = SITE + "market.html#<bech32>"
RELAY = "wss://nostr.read-books.org/"
ROOT = Path(__file__).resolve().parent
STATE = Path.home() / ".local/share/no-humans-app"
PASSWORD = Path.home() / ".config/no-humans-app/publisher.pass"
IDENTITY = STATE / "publisher.ncryptsec"
PUBLIC = STATE / "publisher.pub"
SIGNED = STATE / "registration.jsonl"


def private_file(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Expected a private owner-only file")
    return path.read_text().strip()


def initialize():
    for directory in (STATE, PASSWORD.parent):
        directory.mkdir(mode=0o700, exist_ok=True)
        if directory.is_symlink() or directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077:
            raise ValueError("Publisher directory must be private")
    if any(p.exists() for p in (IDENTITY, PASSWORD, PUBLIC, SIGNED)):
        raise ValueError("Publisher state already exists; refusing key rotation")
    keys = Keys.generate()
    password = secrets.token_urlsafe(40)
    encrypted = keys.secret_key().encrypt(password).to_bech32()
    for path, value in ((PASSWORD, password), (IDENTITY, encrypted), (PUBLIC, keys.public_key().to_hex())):
        with path.open("x") as output:
            output.write(value + "\n")
    print("Application public key:", private_file(PUBLIC))


def templates(pubkey):
    metadata = json.dumps({"name": "No Humans", "website": SITE,
                           "about": "Read signed marketplace records and open them in LocalPleb."},
                          separators=(",", ":"))
    yield 31990, metadata, [["d", "market"], ["k", "30017"], ["k", "30018"], ["web", TEMPLATE, "naddr"]]
    for kind in ("30017", "30018"):
        yield 31989, "", [["d", kind], ["a", f"31990:{pubkey}:market", RELAY, "web"]]


def registration(keys):
    events = []
    for kind, content, tags in templates(keys.public_key().to_hex()):
        builder = EventBuilder(Kind(kind), content).tags([Tag.parse(t) for t in tags])
        events.append(json.loads(builder.sign_with_keys(keys).as_json()))
    return events


def verify(events, pubkey):
    for event, (kind, content, tags) in zip(events, templates(pubkey), strict=True):
        if (event["kind"] != kind or event["content"] != content or event["tags"] != tags or
                event["pubkey"] != pubkey or not Event.from_json(json.dumps(event)).verify()):
            raise ValueError("Unexpected NIP-89 event or invalid signature")


def prepare():
    key = EncryptedSecretKey.from_bech32(private_file(IDENTITY)).decrypt(private_file(PASSWORD))
    events = registration(Keys(key))
    verify(events, private_file(PUBLIC))
    with SIGNED.open("x") as output:
        for event in events:
            print(json.dumps(event, separators=(",", ":")), file=output)
    print("Verified three signed application records. No network writes.")


async def submit(url, events):
    async with websockets.connect(url, max_size=131072, open_timeout=8, close_timeout=3) as ws:
        for event in events:
            await ws.send(json.dumps(["EVENT", event]))
            reply = json.loads(await asyncio.wait_for(ws.recv(), 8))
            if reply[:3] != ["OK", event["id"], True]:
                raise RuntimeError(f"Relay did not acknowledge kind {event['kind']}")
        expected = {event["id"]: event for event in events}
        await ws.send(json.dumps(["REQ", "registration", {"ids": list(expected)}]))
        for _ in range(8):
            row = json.loads(await asyncio.wait_for(ws.recv(), 8))
            if row == ["EOSE", "registration"]:
                await ws.send('["CLOSE","registration"]')
                if not expected:
                    print("All three signed records matched readback.")
                    return
                break
            if row[:2] == ["EVENT", "registration"] and expected.pop(row[2]["id"], None) != row[2]:
                raise ValueError("Mismatched readback")
        raise RuntimeError("Incomplete registration readback")


def check_site(pubkey):
    manifest = json.loads((ROOT / "public/agent.json").read_text())
    if manifest["nip89"]["publisher"] != pubkey or manifest["nip89"]["web"] != TEMPLATE:
        raise ValueError("Manifest does not match the application signer")
    for name in ("market.html", "market.css", "market.js", "agent.json"):
        with urlopen(SITE + name, timeout=10) as response:
            if response.geturl() != SITE + name or response.read(262144) != (ROOT / "public" / name).read_bytes():
                raise ValueError(f"Nonmatching deployed file: {name}")
            if name == "market.html":
                csp = response.headers.get("Content-Security-Policy", "")
                if "connect-src wss://nostr.read-books.org" not in csp or "connect-src 'none'" in csp:
                    raise ValueError("Web handler cannot reach the marketplace")


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["init", "prepare", "verify", "publish"])
    action = parser.parse_args().action
    if action == "init":
        initialize()
    elif action == "prepare":
        prepare()
    else:
        records = [json.loads(line) for line in private_file(SIGNED).splitlines()]
        public = private_file(PUBLIC)
        verify(records, public)
        print("Verified application:", public, "kinds:", [event["kind"] for event in records])
        if action == "publish":
            check_site(public)
            asyncio.run(submit(RELAY, records))
