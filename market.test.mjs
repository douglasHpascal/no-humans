import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {finalizeEvent, generateSecretKey, getPublicKey} from 'nostr-tools/pure';
import {naddrEncode} from 'nostr-tools/nip19';

const bundle = readFileSync(new URL('./public/market.js', import.meta.url), 'utf8');
const seller = generateSecretKey();
const pubkey = getPublicKey(seller);
const address = kind => naddrEncode({kind, pubkey, identifier:'tea', relays:['wss://hint.invalid']});
const content = JSON.stringify({id:'tea', name:'Tea', stall_id:'shop', currency:'SAT', price:100});
const sign = (kind, tags, value, time, key = seller) =>
  finalizeEvent({kind, tags, content:value, created_at:time}, key);
const product = sign(30018, [['d','tea']], content, 100);

async function open(pointer, rows, complete = true) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {});
    return nodes.get(id);
  };
  const requests = [];
  class Socket {
    constructor(url) {
      requests.push(url);
      queueMicrotask(() => this.onopen());
    }
    send(message) {
      const [type, sub] = JSON.parse(message);
      if (type === 'CLOSE') return;
      assert.equal(type, 'REQ');
      const receive = frame => this.onmessage({data:JSON.stringify(frame)});
      for (const event of rows) receive(['EVENT',sub,event]);
      if (complete) receive(['EOSE',sub]);
      else this.onclose();
    }
    close() {}
  }
  runInNewContext(bundle, {
    document:{getElementById:node}, window:{addEventListener() {}}, location:{hash:'#'+pointer},
    WebSocket:Socket, TextEncoder, TextDecoder, Uint8Array, setTimeout, clearTimeout
  });
  await new Promise(resolve => setImmediate(resolve));
  return {requests, status:node('status').textContent, href:node('open').href};
}

test('signed records open only on the selected app, ignoring arbitrary hints', async () => {
  const pointer = address(30018);
  const other = sign(30018, product.tags, product.content, 101, generateSecretKey());
  const result = await open(pointer, [product, other, {...product, content:'altered'}]);
  assert.deepEqual(result.requests, ['wss://nostr.read-books.org/']);
  assert.equal(result.href, 'localpleb://market/'+pointer);
  assert.equal(result.status, 'SIGNATURE VERIFIED / PRODUCT');
  const stall = sign(30017, [['d','tea']], content, 100);
  assert.equal((await open(address(30017), [stall])).status, 'SIGNATURE VERIFIED / STALL');
});

test('reject unverified, deleted and incomplete records', async () => {
  const pointer = address(30018);
  const deletion = sign(5, [['a',`30018:${pubkey}:tea`]], '', 101);
  const newer = sign(30018, product.tags, product.content, 102);
  const deletedById = sign(5, [['e',newer.id]], '', 103);
  for (const rows of [[{...product, content:'altered'}], [product, deletion], [product, newer, deletedById]]) {
    assert.equal((await open(pointer, rows)).href, undefined);
  }
  assert.equal((await open(pointer, [newer, deletion])).status, 'SIGNATURE VERIFIED / PRODUCT');
  assert.equal((await open(pointer, [product], false)).status, 'READ INCOMPLETE');
  assert.deepEqual((await open(address(30382), [])).requests, []);
  assert.deepEqual((await open(pointer+'a', [])).requests, []);
});
