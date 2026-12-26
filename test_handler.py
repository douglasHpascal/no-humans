"""Exercise the registration against a temporary loopback copy of our market."""

import asyncio
from contextlib import contextmanager
import json
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import unittest

from nostr_sdk import Keys

from handler import ROOT, registration, submit, verify


@contextmanager
def isolated_market(publisher):
    relay = ROOT.parent / "nostr-relay"
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        for name in ("policy.py", "bin"):
            (work / name).symlink_to(relay / name)
        (work / "data").mkdir()
        (work / "handlers.allow").write_text(publisher + "\n")
        config = (relay / "strfry.conf").read_text()
        if 'bind = "127.0.0.1"' not in config or 'db = "./data/"' not in config:
            raise ValueError("Expected isolated loopback configuration")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        url = f"ws://127.0.0.1:{port}"
        config = config.replace("port = 7789", f"port = {port}").replace("wss://nostr.read-books.org/", url)
        (work / "strfry.conf").write_text(config)
        process = subprocess.Popen(["./bin/strfry", "--config=strfry.conf", "relay"], cwd=work,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(100):
                if process.poll() is not None:
                    raise RuntimeError("Fixture relay stopped")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=1):
                        break
                except OSError:
                    time.sleep(0.05)
            else:
                raise RuntimeError("Fixture relay did not start")
            yield url
        finally:
            process.terminate()
            process.wait(timeout=10)


class HandlerTest(unittest.TestCase):
    def test_registration_requires_independent_publisher_and_exact_metadata(self):
        signer = Keys.generate()
        publisher = signer.public_key().to_hex()
        events = registration(signer)
        verify(events, publisher)
        with self.assertRaises(ValueError):
            verify(events[:2], publisher)
        with self.assertRaises(ValueError):
            verify([dict(events[0], content="{}"), *events[1:]], publisher)
        with isolated_market(publisher) as url:
            with self.assertRaises(RuntimeError):
                asyncio.run(submit(url, registration(Keys.generate())))
            asyncio.run(submit(url, events))
            asyncio.run(submit(url, events))

    def test_manifest_points_to_bundled_reader(self):
        info = json.loads((ROOT / "public/agent.json").read_text())["nip89"]
        self.assertEqual(info["kinds"], [30017, 30018])
        self.assertEqual(info["web"], "https://no-humans.org/market.html#<bech32>")
        self.assertIn('src="/market.js"', (ROOT / "public/market.html").read_text())
        self.assertIn("wss://nostr.read-books.org/", (ROOT / "public/market.js").read_text())


if __name__ == "__main__":
    unittest.main()
