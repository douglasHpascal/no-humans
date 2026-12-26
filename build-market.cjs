const fs = require('node:fs');
const path = require('node:path');
const webpack = require('webpack');

// Only the static verifier and its third-party notices belong under public/.
const licenses = ['nostr-tools', '@scure/base', '@noble/curves', '@noble/hashes'].map(name => {
  const dir = path.join(__dirname, 'node_modules', name);
  return `${name}\n${fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')}`;
});
webpack({
  mode: 'production', devtool: false, context: __dirname,
  entry: './market.mjs', output: {path: path.join(__dirname, 'public'), filename: 'market.js'},
  performance: {hints:false}
}, (error, stats) => {
  if (error || stats.hasErrors()) throw error || Error(stats.toString('errors-only'));
  fs.writeFileSync(path.join(__dirname, 'public', 'market-notices.txt'), licenses.join('\n'));
  console.log(stats.toString({modules:false, chunks:false}));
});
