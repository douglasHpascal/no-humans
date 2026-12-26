import {readFileSync} from 'node:fs';
import WebSocket from 'ws';
import {verifyEvent} from 'nostr-tools/pure';

const manifest = JSON.parse(readFileSync(new URL('relays.json', import.meta.url)));
const mode = process.argv.slice(2).join(' ');
let url;
if (mode === '--public' && manifest.public[0] === 'wss://nostr.read-books.org/')
  url = manifest.public[0];
else if (mode === '--local' && manifest.localPilot.relays[0] === 'ws://127.0.0.1:7777')
  url = manifest.localPilot.relays[0];
else throw Error('Select --public or --local with the matching relay manifest');
const ws = new WebSocket(url, {maxPayload: 131072});
const results = new Map();
const deadline = setTimeout(() => ws.terminate(), 10000);
let complete = false;
let frames = 0;
ws.on('open', () => ws.send(JSON.stringify(['REQ','offers',{kinds:[30018],limit:50}])));
ws.on('message', bytes => {
  if (++frames > 128) return ws.terminate();
  try {
    const [type, id, e] = JSON.parse(bytes);
    if (id !== 'offers' || complete) return;
    if (type === 'EOSE') {
      complete = true;
      console.log(JSON.stringify([...results.values()]));
      ws.send('["CLOSE","offers"]');
      return ws.close();
    }
    if (results.size >= 50 || type !== 'EVENT' || e.kind !== 30018 || !verifyEvent(e)) return;
    const p = JSON.parse(e.content);
    const tags = e.tags.filter(t => t[0] === 'd');
    if (tags.length === 1 && tags[0][1] === p.id)
      results.set(e.id, [e.id,e.pubkey,p.name,p.price,p.currency]);
  } catch { /* Skip malformed events. */ }
});
ws.on('error', () => console.error('Relay unavailable'));
ws.on('close', () => { clearTimeout(deadline); if (!complete) process.exitCode = 1; });
