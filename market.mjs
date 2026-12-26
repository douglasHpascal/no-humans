import {bech32} from '@scure/base';
import {verifyEvent} from 'nostr-tools/pure';

const relay = 'wss://nostr.read-books.org/';
const byId = id => document.getElementById(id);
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

function address(pointer) {
  if (!/^naddr1[a-z0-9]{6,1018}$/.test(pointer)) throw Error();
  const {prefix, words} = bech32.decode(pointer, 1024);
  if (prefix !== 'naddr') throw Error();
  const data = Uint8Array.from(bech32.fromWords(words));
  const fields = new Map();
  for (let i = 0; i < data.length;) {
    const tag = data[i++], length = data[i++];
    if (length === undefined || i + length > data.length) throw Error();
    if ([0, 2, 3].includes(tag)) {
      if (fields.has(tag)) throw Error();
      fields.set(tag, data.slice(i, i + length));
    }
    i += length; // No relay hints or external redirects.
  }
  if (!fields.has(0) || fields.get(2)?.length !== 32 || fields.get(3)?.length !== 4) throw Error();
  const id = new TextDecoder('utf-8', {fatal:true}).decode(fields.get(0));
  const kind = new DataView(fields.get(3).buffer).getUint32(0);
  if (!id.trim() || ![30017, 30018].includes(kind)) throw Error();
  return {kind, id, author:hex(fields.get(2))};
}

function read({kind, id, author}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(relay);
    const records = new Map(), deleted = new Set();
    let cutoff = -1, frames = 0, bytes = 0, finished = false;
    const timer = setTimeout(fail, 9000);
    function fail() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.close();
      reject(Error('Incomplete relay response'));
    }
    socket.onclose = socket.onerror = fail;
    socket.onopen = () => socket.send(JSON.stringify(['REQ','record',
      {authors:[author], kinds:[kind], '#d':[id], limit:1},
      {authors:[author], kinds:[5], limit:100}]));
    socket.onmessage = ({data}) => {
      if (finished) return;
      if (typeof data !== 'string' || ++frames > 128 || data.length > 65536 ||
          (bytes += data.length) > 1048576) return fail();
      try {
        const [type, sub, e] = JSON.parse(data);
        if (sub !== 'record') return;
        if (type === 'CLOSED') return fail();
        if (type === 'EOSE') {
          finished = true;
          clearTimeout(timer);
          socket.send('["CLOSE","record"]');
          socket.close();
          const latest = [...records.values()].sort((a,b) =>
            b.created_at - a.created_at || (a.id < b.id ? -1 : 1))[0];
          return resolve(latest && !deleted.has(latest.id) && latest.created_at > cutoff ? latest : null);
        }
        if (type !== 'EVENT' || e.pubkey !== author || ![kind,5].includes(e.kind) ||
            !Number.isSafeInteger(e.created_at) || e.created_at <= 0 || e.created_at > Date.now()/1000 ||
            !verifyEvent(e)) return;
        if (e.kind === 5) {
          for (const [key,value] of e.tags) {
            if (key === 'e') deleted.add(value);
            if (key === 'a' && value === `${kind}:${author}:${id}`) cutoff = Math.max(cutoff, e.created_at);
          }
        } else {
          const identifiers = e.tags.filter(t => t[0] === 'd');
          if (identifiers.length === 1 && identifiers[0][1] === id) records.set(e.id, e);
        }
      } catch { fail(); }
    };
  });
}

function notice(status, title, message) {
  byId('status').textContent = status;
  byId('title').textContent = title;
  byId('message').textContent = message;
}

async function show() {
  const pointer = location.hash.slice(1);
  let target;
  try { target = address(pointer); }
  catch { return notice('INVALID ADDRESS', 'No record', 'Expected a product or stall naddr. No relay contacted.'); }
  notice('READING MARKET', 'Checking signature', 'Waiting for a signed record.');
  try {
    const event = await read(target);
    if (!event) return notice('NO CURRENT RECORD', 'Not listed', 'No matching signed listing was found on this market.');
    const item = JSON.parse(event.content);
    const product = target.kind === 30018;
    if (item.id !== target.id || typeof item.name !== 'string' || !item.name.trim() ||
        typeof item.currency !== 'string' || !item.currency.trim() ||
        (product && (!Number.isFinite(item.price) || item.price < 0 ||
          typeof item.stall_id !== 'string' || !item.stall_id.trim()))) throw Error();
    notice(`SIGNATURE VERIFIED / ${product ? 'PRODUCT' : 'STALL'}`, item.name,
      typeof item.description === 'string' ? item.description : '');
    byId('price-row').hidden = !product;
    if (product) byId('price').textContent = `${item.price} ${item.currency}`;
    byId('author').textContent = event.pubkey;
    byId('event').textContent = event.id;
    byId('open').href = `localpleb://market/${pointer}`;
    byId('record').hidden = false;
  } catch {
    notice('READ INCOMPLETE', 'Record unavailable', 'Could not verify a complete response. Reload to retry.');
  }
}

window.addEventListener('hashchange', () => location.reload());
show();
