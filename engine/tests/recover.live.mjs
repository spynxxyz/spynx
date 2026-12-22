// Live check of kit/recover.js against real blocks (public RPCs, read-only). usage: node tests/recover.live.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const here = new URL('..', import.meta.url).pathname;
vm.runInThisContext('var window = globalThis;' + readFileSync(here + 'kit/noble.js', 'utf8'));
vm.runInThisContext(readFileSync(here + 'kit/recover.js', 'utf8'));
const R = globalThis.SpynxRecover;
const rpc = async (u, method, params) => { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }); const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result; };
const CH = { robinhood: 'https://robinhood-rpc.publicnode.com', eth: 'https://ethereum-rpc.publicnode.com', arb: 'https://arbitrum-one-rpc.publicnode.com', base: 'https://base-rpc.publicnode.com' };
let pass = 0, fail = 0; const types = {};
const seen = {};
for (const [name, u] of Object.entries(CH)) {
  const head = parseInt(await rpc(u, 'eth_blockNumber', []), 16);
  for (const bn of [head - 5, head - 6]) {
    const b = await rpc(u, 'eth_getBlockByNumber', ['0x' + bn.toString(16), true]);
    for (const tx of b.transactions) {
      const t = parseInt(tx.type || '0x0', 16);
      if (t > 4) { types[name + ':0x' + t.toString(16) + '(skip)'] = (types[name + ':0x' + t.toString(16) + '(skip)'] || 0) + 1; continue; }
      const k = name + ':' + t + (t === 0 ? (parseInt(tx.v, 16) <= 28 ? 'pre155' : '155') : '');
      try {
        const r = R.fromRpcTx(tx);
        if (r.match && r.txHashMatch) { pass++; types[k] = (types[k] || 0) + 1; seen[k] = seen[k] || tx.hash; }
        else { fail++; console.log('FAIL', k, tx.hash, r.match, r.txHashMatch); }
      } catch (e) { fail++; console.log('ERR', k, tx.hash, e.message); }
    }
  }
}
// raw path on a few
for (const [k, h] of Object.entries(seen).slice(0, 6)) {
  const u = CH[k.split(':')[0]];
  try { const raw = await rpc(u, 'eth_getRawTransactionByHash', [h]); const tx = await rpc(u, 'eth_getTransactionByHash', [h]);
    const r = R.fromRaw(raw, tx.from); if (r.match && r.txHash === h) { pass++; } else { fail++; console.log('RAW FAIL', k, h); } } catch (e) { console.log('raw skip', k, e.message); }
}
// historic pre-EIP-155 tx (first ever ETH transfer, block 46147)
const old = await rpc(CH.eth, 'eth_getTransactionByHash', ['0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060']);
const ro = R.fromRpcTx(old); if (ro.match && ro.txHashMatch) { pass++; types['eth:0pre155(2015)'] = 1; } else { fail++; console.log('FAIL old', ro); }
const pf = R.proof(ro.publicKey, old.from); if (pf.match) pass++; else { fail++; console.log('proof fail'); }
console.log(JSON.stringify(types));
console.log('recover live:', pass, 'passed,', fail, 'failed');
process.exit(fail ? 1 : 0);
