import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {parseArgs} from 'node:util';
import WebSocket from 'ws';
import {verifyEvent} from 'nostr-tools/pure';

async function supportsSearch(url) {
  try {
    const response = await fetch(url.replace(/^ws/, 'http'), {
      headers: {Accept:'application/nostr+json'}, redirect:'error', signal:AbortSignal.timeout(3000)
    });
    if (!response.ok) return false;
    const {supported_nips} = await response.json();
    return Array.isArray(supported_nips) && supported_nips.includes(50);
  } catch { return false; }
}

function query(ws, sub, filter) {
  return new Promise((resolve, reject) => {
    const rows = new Map();
    let frames = 0;
    const timer = setTimeout(fail, 10000);
    function finish(error) {
      clearTimeout(timer);
      ws.off('message', receive);
      ws.off('close', fail);
      if (error) reject(error);
      else resolve([...rows.values()]);
    }
    function fail() { finish(Error(`Incomplete ${sub} response`)); }
    function receive(bytes) {
      if (++frames > 128) return fail();
      try {
        const [type, id, event] = JSON.parse(bytes);
        if (id !== sub) return;
        if (type === 'CLOSED' && sub === 'text') {
          rows.clear(); // Keep the completed tag page, never a partial text page.
          return finish();
        }
        if (type === 'CLOSED') return fail();
        if (type === 'EOSE') {
          ws.send(JSON.stringify(['CLOSE',sub]));
          return finish();
        }
        if (type === 'EVENT' && filter.kinds.includes(event.kind) && !rows.has(event.id) &&
            Number.isSafeInteger(event.created_at) && verifyEvent(event)) rows.set(event.id, event);
      } catch { /* Skip malformed events. */ }
    }
    ws.on('message', receive);
    ws.once('close', fail);
    ws.send(JSON.stringify(['REQ', sub, filter]));
  });
}

function newer(event, previous) {
  return !previous || event.created_at > previous.created_at ||
    (event.created_at === previous.created_at && event.id < previous.id);
}

async function products(ws, term, fullText) {
  const filter = {kinds:[30018], limit:50};
  const events = await query(ws, 'offers', term ? {...filter, '#t':[term]} : filter);
  if (fullText) events.push(...await query(ws, 'text', {...filter, search:term}));
  const latest = new Map();
  for (const event of events) {
    let item;
    try { item = JSON.parse(event.content); } catch { continue; }
    if (!item || ![item.id, item.name, item.currency].every(v => typeof v === 'string' && v.trim()) ||
        !Number.isFinite(item.price) || item.price < 0) continue;
    const ids = event.tags.filter(t => t[0] === 'd');
    if (ids.length !== 1 || ids[0].length !== 2 || ids[0][1] !== item.id) continue;
    const address = `${event.pubkey}:${item.id}`;
    if (newer(event, latest.get(address)?.event)) latest.set(address, {event, item});
  }
  const rows = [];
  for (const {event, item} of latest.values()) {
    if (term && !event.tags.some(t => t[0] === 't' && t[1] === term)) {
      const text = [item.name, item.description].filter(v => typeof v === 'string').join(' ').toLowerCase();
      if (!term.split(/\s+/).every(word => text.includes(word))) continue;
    }
    rows.push([event.id, event.pubkey, item.name, item.price, item.currency]);
  }
  return rows.slice(0, 50);
}

async function scores(ws, issuer, sellers) {
  const events = await query(ws, 'scores', {kinds:[30382], authors:[issuer], '#d':sellers, limit:sellers.length});
  const now = Math.floor(Date.now()/1000);
  const latest = new Map(), results = new Map();
  for (const event of events) {
    if (event.pubkey !== issuer || event.content !== '' || event.created_at > now ||
        event.created_at <= now - 30*86400 || !event.tags.every(t => t.length === 2)) continue;
    const tags = new Map(event.tags);
    const seller = tags.get('d');
    if (!sellers.includes(seller) || tags.get('localpleb_policy') !== 'cooperation-v1' ||
        tags.size !== event.tags.length) continue;
    const counts = [tags.get('localpleb_positive'), tags.get('localpleb_negative')];
    if (!counts.every(n => typeof n === 'string' && /^(0|[1-9][0-9]{0,9})$/.test(n))) continue;
    const [positive, negative] = counts.map(Number);
    const trades = positive + negative;
    if (Math.max(positive, negative) > 2147483647 || tags.get('localpleb_trades') !== String(trades)) continue;
    const rank = negative ? Math.min(99, Math.floor((100*positive + Math.floor(trades/2))/trades)) : 100;
    if (tags.size !== (trades ? 6 : 5) || tags.get('rank') !== (trades ? String(rank) : undefined)) continue;
    if (newer(event, latest.get(seller))) {
      latest.set(seller, event);
      results.set(seller, trades ? {rank, trades} : null);
    }
  }
  return results;
}

const {values:args} = parseArgs({options:{
  public:{type:'boolean'}, local:{type:'boolean'}, search:{type:'string'}, mediator:{type:'string'}
}});
const term = args.search?.trim().toLowerCase();
if (args.public === args.local || term === '' ||
    (args.mediator !== undefined && !/^[0-9a-f]{64}$/.test(args.mediator)))
  throw Error('Select --public or --local [--search term] [--mediator trusted-public-key-hex]');
const manifest = JSON.parse(readFileSync(new URL('relays.json', import.meta.url)));
const url = args.public ? 'wss://nostr.read-books.org/' : 'ws://127.0.0.1:7777';
const endpoints = args.public ? manifest.public : manifest.localPilot.relays;
if (endpoints.length !== 1 || endpoints[0] !== url) throw Error('Relay manifest mismatch');
const fullText = term && await supportsSearch(url);
const ws = new WebSocket(url, {maxPayload:131072, handshakeTimeout:5000});
ws.on('error', () => ws.terminate());
try {
  await once(ws, 'open');
  const rows = await products(ws, term, fullText);
  if (args.mediator && rows.length) {
    const ratings = await scores(ws, args.mediator, [...new Set(rows.map(row => row[1]))]);
    for (const row of rows) row.push(ratings.get(row[1]) ?? null);
  }
  console.log(JSON.stringify(rows));
} finally {
  ws.close();
}
