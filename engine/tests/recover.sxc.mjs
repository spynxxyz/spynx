// kit/recover.js with the SITE bundle (window.SXC, @noble/curves 2.x) instead of kit/noble.js. Uses saved real txs (tests/fixtures/txs.json).
import { readFileSync, existsSync } from 'node:fs'; import vm from 'node:vm';
const here = new URL('..', import.meta.url).pathname;
const sxc = process.env.SXC || '<local>';
vm.runInThisContext('var window = globalThis;' + readFileSync(sxc, 'utf8'));
if (!globalThis.SXC) throw new Error('no SXC');
vm.runInThisContext(readFileSync(here + 'kit/recover.js', 'utf8'));
const R = globalThis.SpynxRecover;
const txs = JSON.parse(readFileSync(here + 'tests/fixtures/txs.json', 'utf8'));
let pass = 0, fail = 0;
for (const tx of txs) { try { const r = R.fromRpcTx(tx); if (r.match && r.txHashMatch && R.proof(r.publicKey, tx.from).match && R.proof(r.publicKeyCompressed, tx.from).match) pass++; else { fail++; console.log('FAIL', tx.hash); } } catch (e) { fail++; console.log('ERR', tx.hash, e.message); } }
console.log('recover with SXC (@noble/curves 2.x):', pass, 'passed,', fail, 'failed');
process.exit(fail ? 1 : 0);
