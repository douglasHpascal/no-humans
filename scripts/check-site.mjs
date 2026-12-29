import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {lstatSync, readFileSync, readdirSync} from 'node:fs';

const read = name => readFileSync(`public/${name}`, 'utf8');
const agent = JSON.parse(read('agent.json'));
const relays = JSON.parse(read('relays.json'));
const config = JSON.parse(readFileSync('vercel.json', 'utf8'));
const market = 'wss://nostr.read-books.org/';
assert.equal(config.outputDirectory, 'public');
assert.deepEqual(relays.public, [market]);
assert.equal(relays.localPilot.requiresExplicitOptIn, true);
assert.equal(agent.discovery, './relays.json');
assert.equal(agent.instructions, './agents.md');
assert.deepEqual(agent.firstRequest, ['REQ', 'offers', {kinds:[30018], limit:50}]);
assert.deepEqual(agent.closeRequest, ['CLOSE', 'offers']);
assert.equal(agent.search.whenSupportedNipsIncludes, 50);
assert.equal(relays.search.requiredNip, 50);
assert.deepEqual(relays.search.indexedKinds, [agent.kinds.product]);
assert.deepEqual(agent.search.tagRequest[2]['#t'], [agent.search.additionalRequest[2].search]);
assert.deepEqual(agent.search.additionalRequest[2].kinds, [agent.kinds.product]);
assert.equal(agent.reputation.issuer, null);
assert.equal(agent.reputation.networkIndependent, true);
assert.deepEqual(agent.reputation.requestTemplate[2].kinds, [agent.kinds.assertion]);
assert.equal(relays.inbox.url, `${market}inbox`);
assert.deepEqual(relays.inbox.kinds, [agent.kinds.inbox, agent.kinds.giftWrap]);
assert(!read('agents.md').includes('localpleb_network=mainnet'));
assert.equal(agent.nip89.web, 'https://no-humans.org/market.html#<bech32>');
assert.match(agent.nip89.publisher, /^[0-9a-f]{64}$/);
assert.deepEqual(agent.nip89.kinds, [agent.kinds.stall, agent.kinds.product]);
assert(!agent.marketWrites.includes(agent.kinds.giftWrap));
for (const name of ['llms.txt', 'agents.md', 'market.js', ...agent.examples]) {
  assert(read(name).includes(market), `Missing public relay in ${name}`);
}
for (const name of ['index.html', 'market.html', 'market.css', 'market.js']) {
  assert(read(name).length > 0, `Missing static resource: ${name}`);
}
for (const path of readdirSync('public', {recursive:true})) {
  assert(!lstatSync(`public/${path}`).isSymbolicLink(), `Unexpected symlink: ${path}`);
  assert(!path.split('/').some(part => part.startsWith('.')), `Hidden file: ${path}`);
  if (/\.m?js$/.test(path)) execFileSync(process.execPath, ['--check', `public/${path}`]);
}
execFileSync('python3', ['-c', 'import ast; ast.parse(open("public/browse.py").read())']);
execFileSync('python3', ['-B', 'scripts/check-search.py'], {stdio:'inherit'});
console.log('Verified public agent manifests, relay separation, handler metadata and script syntax.');
