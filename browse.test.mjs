import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {finalizeEvent, generateSecretKey, getPublicKey} from 'nostr-tools/pure';
import {WebSocketServer} from 'ws';

const seller = generateSecretKey(), mediator = generateSecretKey();
const trader = getPublicKey(seller), issuer = getPublicKey(mediator);
const now = Math.floor(Date.now()/1000);
const product = (id, name, tags = []) => finalizeEvent({
  kind:30018, created_at:now, tags:[['d',id], ...tags],
  content:JSON.stringify({id, name, stall_id:'shop', price:20, currency:'SAT'})
}, seller);
const topic = product('a', 'Morning blend', [['t','coffee']]);
const title = product('b', 'Coffee beans');
const unrelated = product('c', 'Tea');
function score(positive, negative, rank, age, author = mediator) {
  const tags = [['d',trader], ['localpleb_policy','cooperation-v1'],
    ['localpleb_positive',String(positive)], ['localpleb_negative',String(negative)],
    ['localpleb_trades',String(positive + negative)]];
  if (rank !== null) tags.push(['rank',String(rank)]);
  return finalizeEvent({kind:30382, created_at:now-age, tags, content:''}, author);
}

// Bind only the examples' explicit loopback endpoint; never contact the public market.
test('read-only agent examples', async t => {
  let nips, scores, refuseText, requests;
  const server = createServer((req, res) => {
    assert.equal(req.headers.accept, 'application/nostr+json');
    res.end(JSON.stringify({supported_nips:nips}));
  });
  const sockets = new WebSocketServer({server});
  sockets.on('connection', ws => ws.on('message', bytes => {
    const [type, id, filter] = JSON.parse(bytes);
    if (type === 'CLOSE') return;
    assert.equal(type, 'REQ');
    requests.push(filter);
    if (filter.search && refuseText) return ws.send(JSON.stringify(['CLOSED', id, 'index unavailable']));
    const events = filter['#d'] ? scores : filter.search ?
      [title, topic, unrelated, {...title, id:'0'.repeat(64)}] : [topic];
    for (const event of events) ws.send(JSON.stringify(['EVENT',id,event]));
    ws.send(JSON.stringify(['EOSE',id]));
  }));
  server.listen(7777, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { sockets.close(); server.close(); });

  const clients = [[process.execPath, 'public/browse.mjs']];
  if (process.env.BROWSE_PYTHON) clients.push([process.env.BROWSE_PYTHON, 'public/browse.py']);
  for (const [runtime, file] of clients) {
    await t.test(file, async () => {
      async function browse(...args) {
        requests = [];
        const {stdout} = await promisify(execFile)(runtime, [file, '--local', ...args], {timeout:15000});
        return JSON.parse(stdout);
      }
      assert.equal((await browse())[0].length, 5);
      assert.deepEqual(requests, [{kinds:[30018], limit:50}]);
      const search = ['--search','Coffee'];
      nips = ['50'];
      assert.equal((await browse(...search)).length, 1);
      assert.deepEqual(requests, [{kinds:[30018], '#t':['coffee'], limit:50}]);
      nips = [50];
      refuseText = true;
      assert.equal((await browse(...search))[0][0], topic.id);
      assert.equal(requests[1].search, 'coffee');
      refuseText = false;
      scores = [score(0,2,0,30), score(1,0,100,5,seller), score(4,0,75,4),
        {...score(4,0,100,3), sig:'0'.repeat(128)}, score(4,0,100,-3600)];
      const rated = [...search, '--mediator', issuer];
      const rows = await browse(...rated);
      assert.deepEqual(rows.map(r => r[0]), [topic.id, title.id]);
      assert.deepEqual(rows.map(r => r[5]), [{rank:0,trades:2},{rank:0,trades:2}]);
      assert.deepEqual(requests.slice(2), [{kinds:[30382],authors:[issuer],'#d':[trader],limit:1}]);
      scores.unshift(score(0,0,null,10));
      assert.equal((await browse(...rated))[0][5], null);
      scores = [score(1,0,100,30*86400)];
      assert.equal((await browse(...rated))[0][5], null);
    });
  }
});
