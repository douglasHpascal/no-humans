"""Read verified products and, optionally, a trusted mediator's scores."""
import argparse
from http.client import HTTPConnection, HTTPException, HTTPSConnection
import json
import math
from pathlib import Path
import re
import time

from nostr_sdk import Event
from websockets.sync.client import connect


def supports_search(url):
    client = HTTPSConnection if url.startswith("wss:") else HTTPConnection
    conn = client(url.split("://")[1].rstrip("/"), timeout=3)
    try:
        conn.request("GET", "/", headers={"Accept": "application/nostr+json"})
        response = conn.getresponse()
        if response.status != 200:
            return False
        info = json.loads(response.read(65536))
        nips = info.get("supported_nips") if isinstance(info, dict) else None
        return isinstance(nips, list) and 50 in nips
    except (OSError, HTTPException, ValueError):
        return False
    finally:
        conn.close()


def query(ws, sub, filters):
    ws.send(json.dumps(["REQ", sub, filters]))
    deadline = time.monotonic() + 10
    rows = {}
    for _ in range(128):
        msg = json.loads(ws.recv(timeout=max(0, deadline - time.monotonic())))
        if msg[:2] == ["EOSE", sub]:
            ws.send(json.dumps(["CLOSE", sub]))
            return rows.values()
        if msg[:2] == ["CLOSED", sub]:
            if sub == "text":
                return []
            raise SystemExit(f"Relay refused {sub}")
        if msg[:2] != ["EVENT", sub]:
            continue
        try:
            row = msg[2]
            if row["kind"] in filters["kinds"] and row["id"] not in rows and Event.from_json(json.dumps(row)).verify():
                rows[row["id"]] = row
        except Exception:
            continue  # Malformed or unsigned event.
    raise SystemExit(f"Incomplete {sub} response")


def newer(event, previous):
    return not previous or (-event["created_at"], event["id"]) < (-previous["created_at"], previous["id"])


def products(ws, term, full_text):
    filters = {"kinds": [30018], "limit": 50}
    topics = {"#t": [term]} if term else {}
    batches = [query(ws, "offers", {**filters, **topics})]
    if full_text:
        batches.append(query(ws, "text", {**filters, "search": term}))
    latest = {}
    for batch in batches:
        for event in batch:
            try:
                item = json.loads(event["content"])
                if not all(isinstance(item[k], str) and item[k].strip() for k in ("id", "name", "currency")):
                    continue
                price = item["price"]
                if type(price) not in (int, float) or not math.isfinite(price) or price < 0:
                    continue
                if [t for t in event["tags"] if t[:1] == ["d"]] != [["d", item["id"]]]:
                    continue
                address = event["pubkey"], item["id"]
                if address not in latest or newer(event, latest[address][0]):
                    latest[address] = event, item
            except (ValueError, KeyError, TypeError, OverflowError):
                continue
    rows = []
    for event, item in latest.values():
        if term and not any(t[:2] == ["t", term] for t in event["tags"]):
            text = " ".join(v for v in (item["name"], item.get("description")) if isinstance(v, str)).lower()
            if not all(word in text for word in term.split()):
                continue
        rows.append([event["id"], event["pubkey"], item["name"], item["price"], item["currency"]])
    return rows[:50]


def scores(ws, issuer, sellers):
    events = query(ws, "scores", {"kinds": [30382], "authors": [issuer], "#d": sellers, "limit": len(sellers)})
    latest, results = {}, {}
    now = int(time.time())
    for event in events:
        if event["pubkey"] != issuer or event["content"] or not now - 30 * 86400 < event["created_at"] <= now:
            continue
        if not all(len(t) == 2 for t in event["tags"]):
            continue
        tags = dict(event["tags"])
        seller = tags.get("d")
        if seller not in sellers or tags.get("localpleb_policy") != "cooperation-v1" or len(tags) != len(event["tags"]):
            continue
        counts = [tags.get("localpleb_" + key, "") for key in ("positive", "negative")]
        if not all(re.fullmatch("0|[1-9][0-9]{0,9}", n) for n in counts):
            continue
        positive, negative = map(int, counts)
        trades = positive + negative
        if max(positive, negative) > 2147483647 or tags.get("localpleb_trades") != str(trades):
            continue
        rank = 100 if not negative else min(99, (100 * positive + trades // 2) // trades)
        if len(tags) != (6 if trades else 5) or tags.get("rank") != (str(rank) if trades else None):
            continue
        if newer(event, latest.get(seller)):
            latest[seller] = event
            results[seller] = {"rank": rank, "trades": trades} if trades else None
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--public", action="store_true")
    mode.add_argument("--local", action="store_true")
    parser.add_argument("--search", type=lambda s: s.strip().lower())
    parser.add_argument("--mediator", help="Trusted mediator's lowercase public key hex")
    args = parser.parse_args()
    if args.search == "" or (args.mediator is not None and not re.fullmatch("[0-9a-f]{64}", args.mediator)):
        parser.error("Expected a nonempty search or a lowercase 64-hex mediator public key")
    manifest = json.loads(Path(__file__).with_name("relays.json").read_text())
    url = "wss://nostr.read-books.org/" if args.public else "ws://127.0.0.1:7777"
    if (manifest["public"] if args.public else manifest["localPilot"]["relays"]) != [url]:
        parser.error("Relay manifest mismatch")
    full_text = args.search and supports_search(url)
    with connect(url, proxy=None, open_timeout=5, close_timeout=2, max_size=131072) as ws:
        rows = products(ws, args.search, full_text)
        if args.mediator and rows:
            ratings = scores(ws, args.mediator, list(dict.fromkeys(row[1] for row in rows)))
            for row in rows:
                row.append(ratings.get(row[1]))
    print(json.dumps(rows, ensure_ascii=True))


if __name__ == "__main__":
    main()
