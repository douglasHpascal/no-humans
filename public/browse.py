"""Read one bounded product page from the explicitly selected market."""
import json
from pathlib import Path
import sys
import time

from nostr_sdk import Event
from websockets.sync.client import connect

manifest = json.loads(Path(__file__).with_name("relays.json").read_text())
if sys.argv[1:] == ["--public"] and manifest["public"] == ["wss://nostr.read-books.org/"]:
    url = manifest["public"][0]
elif sys.argv[1:] == ["--local"] and manifest["localPilot"]["relays"] == ["ws://127.0.0.1:7777"]:
    url = manifest["localPilot"]["relays"][0]
else:
    raise SystemExit("Select --public or --local with the matching relay manifest")
offers = {}
with connect(url, proxy=None, open_timeout=5, close_timeout=2, max_size=131072) as ws:
    ws.send(json.dumps(["REQ", "offers", {"kinds": [30018], "limit": 50}]))
    deadline = time.monotonic() + 10
    for _ in range(128):
        msg = json.loads(ws.recv(timeout=max(0, deadline - time.monotonic())))
        if msg[:2] == ["EOSE", "offers"]:
            break
        if msg[:2] != ["EVENT", "offers"]:
            continue
        try:
            row = msg[2]
            if len(offers) >= 50 or row["kind"] != 30018 or not Event.from_json(json.dumps(row)).verify():
                continue
            data = json.loads(row["content"])
            if [tag for tag in row["tags"] if tag[:1] == ["d"]] != [["d", data["id"]]]:
                continue
            offers[row["id"]] = [row["id"], row["pubkey"], data["name"], data["price"], data["currency"]]
        except Exception:
            continue
    else:
        raise SystemExit("Incomplete relay response")
    ws.send('["CLOSE","offers"]')
print(json.dumps(list(offers.values()), ensure_ascii=True))
