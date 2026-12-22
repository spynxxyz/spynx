// End-to-end check against the deployed engine with REAL data (Robinhood Chain, Ethereum, Pons, QRNG). Read-only except one
// throwaway Q-Bind binding (fresh wallet key + fresh ML-DSA-65 key made in memory), printed as TEST_BINDING so it can be removed:
//   python3 -I dbq.py --remove-binding <id>   and   python3 -I dbq.py --reset-scan-stats
// usage: BASE=https://spynx.pages.dev node tests/remote.mjs
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomBytes } from 'node:crypto';

const here = new URL('..', import.meta.url).pathname;
vm.runInThisContext('var window = globalThis;');
for (const f of ['noble.js', 'pq.js', 'recover.js', 'verify.js']) vm.runInThisContext(readFileSync(here + 'kit/' + f, 'utf8'));
const N = globalThis.QHNoble, R = globalThis.SpynxRecover, V = globalThis.SpynxVerify, PQ = globalThis.SpynxPQ;
const BASE = process.env.BASE || 'https://spynx.pages.dev';
let pass = 0, fail = 0, receipts = 0;
const ok = (c, name, x) => { if (c) { pass++; console.log('ok  ', name); } else { fail++; console.log('FAIL', name, x === undefined ? '' : JSON.stringify(x).slice(0, 600)); } };
const code = (r) => r.json && r.json.error && r.json.error.code;
let SIGNER = null;
function indep(message, sig) {   // EIP-191 recovery from curve primitives (not the kit)
  const bytes = new TextEncoder().encode(message);
  const hash = N.keccak_256(N.concatBytes(new TextEncoder().encode('\x19Ethereum Signed Message:\n' + bytes.length), bytes));
  const s = sig.replace(/^0x/, '');
  const pub = N.secp256k1.Signature.fromCompact(s.slice(0, 128)).addRecoveryBit(parseInt(s.slice(128, 130), 16) - 27).recoverPublicKey(hash).toRawBytes(false);
  return '0x' + N.bytesToHex(N.keccak_256(pub.slice(1)).slice(-20));
}
const times = [];
async function call(method, p, body) {
  const t0 = Date.now();
  const r = await fetch(BASE + p, { method, headers: { 'content-type': 'application/json', 'user-agent': 'spynx-remote-test' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  const ms = Date.now() - t0; times.push([method + ' ' + p.slice(0, 60), r.status, ms]);
  let json = null; try { json = JSON.parse(text); } catch (e) {}
  if (json && json.receipt && SIGNER && !p.startsWith('/mcp')) {
    const v = V.receipt(text, SIGNER);
    const good = v.valid && indep(json.receipt.message, json.receipt.signature) === SIGNER;
    if (good) receipts++; else ok(false, 'receipt ' + p, v);
  } else if (p.startsWith('/api/') && SIGNER && r.status !== 204) ok(false, 'no receipt on ' + p, text.slice(0, 200));
  return { status: r.status, headers: r.headers, json, text, ms };
}

// ---------- health ----------
let r = await call('GET', '/api/health');
SIGNER = r.json && r.json.signer;
ok(r.status === 200 && /^0x[0-9a-f]{40}$/.test(SIGNER || '') && r.json.db === 'ok', 'health, signer ' + SIGNER, r.json);
ok(V.receipt(r.text, SIGNER).valid, 'health receipt');
r = await call('GET', '/api/health?deep=1');
const up = r.json.upstreams || {};
console.log('     upstreams:', Object.entries(up).map(([k, v]) => k + '=' + (v.ok ? 'ok' : v.status || v.error)).join(' · '));
ok(up['rpc robinhood-rpc.publicnode.com'].ok && up.pons.ok && up.qrng.ok, 'deep health: main upstreams reachable from the Worker');

// ---------- chain ----------
r = await call('GET', '/api/chain');
ok(r.status === 200 && r.json.chainId === 4663 && r.json.block > 143000000 && /^0x[0-9a-f]{64}$/.test(r.json.blockHash) && r.json.ethUsd > 100 && r.json.gasGwei > 0, 'chain ticker (block ' + (r.json && r.json.block) + ', ETH $' + (r.json && r.json.ethUsd) + ' via ' + (r.json && r.json.ethUsdSource) + ')', r.json);
const HEAD = r.json;

// ---------- feed → real examples ----------
r = await call('GET', '/api/feed?sort=new&limit=40');
ok(r.status === 200 && r.json.items.length >= 10 && r.json.items.every((x) => /^0x[0-9a-f]{40}$/.test(x.ca) && x.pons === 'https://ponsfamily.com/launchpad/' + x.ca), 'feed newest (' + (r.json && r.json.items.length) + ' launches)', r.json && r.json.error);
const feed = r.json.items;
ok(feed.every((x, i) => i === 0 || x.createdAt <= feed[i - 1].createdAt) && feed.every((x) => !x.artwork || x.artwork.startsWith('https://')), 'feed newest first, artwork https');
const NEWEST = feed[0];
console.log('     newest Pons launch:', NEWEST.symbol, NEWEST.ca, 'age', NEWEST.ageSec + 's', 'tax', NEWEST.taxBps, 'quote', NEWEST.quote.symbol, 'fee', NEWEST.feeRecipient.type);
r = await call('GET', '/api/feed?sort=new&limit=5&cursor=' + encodeURIComponent(r.json.nextCursor));
ok(r.status === 200 && r.json.items.length === 5 && r.json.items[0].createdAt <= feed[feed.length - 1].createdAt, 'feed next page (cursor)');
r = await call('GET', '/api/feed?sort=volume&limit=10&stage=graduated');
ok(r.status === 200 && r.json.sort === 'volume' && r.json.items.every((x) => x.stage === 'graduated'), 'feed volume + stage filter');
r = await call('GET', '/api/feed?sort=new&quote=eth&maxTax=0');
ok(r.status === 200 && r.json.items.every((x) => ['ETH', 'WETH'].includes(x.quote.symbol) && (x.taxBps || 0) === 0), 'feed quote=eth&maxTax=0 filter');

// ---------- scan ----------
const BUSY = '0x15d24b87794b22c283138149560136fce2e0aca1';          // NovaAI deployer (Pons), ~300 txs on Robinhood Chain
r = await call('GET', '/api/scan?address=' + BUSY);
let s = r.json;
ok(r.status === 200 && s.status === 'EXPOSED' && s.exposedOn.includes(4663) && ['A', 'B', 'C', 'D', 'E', 'F'].includes(s.grade) && s.reasons.length >= 2, 'scan busy ' + BUSY + ' → ' + (s && s.status + ' ' + s.grade + ' ' + s.score) + ' (' + r.ms + ' ms)', s && s.error);
ok(s.publicKey && s.publicKey.match && s.publicKey.tx.txHashMatch && R.proof(s.publicKey.publicKey, BUSY).match, 'busy: public key recovered on the engine, proof holds', s.publicKey);
// recompute the key ourselves from the same tx read straight from a public RPC
const txj = await (await fetch('https://robinhood.drpc.org', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionByHash', params: [s.publicKey.tx.hash] }) })).json();
const mine = R.fromRpcTx(txj.result);
ok(mine.publicKey === s.publicKey.publicKey && mine.match, 'busy: same key recomputed locally from the RPC tx');
ok(s.chains.length === 4 && s.chains[0].nonce > 100 && s.chains[0].firstTx && s.chains[0].firstTx.nonce === 0, 'busy: Robinhood first tx found (' + (s.chains[0].firstTx && s.chains[0].firstTx.hash) + ' via ' + s.chains[0].txLookup + ')', s.chains[0]);
ok(s.valueUsd > 0 && s.valueAtRiskUsd === s.valueUsd && s.subrequests <= 46, 'busy: value at risk $' + s.valueUsd + ', ' + s.subrequests + ' subrequests');
r = await call('GET', '/api/scan?address=' + BUSY + '&tokens=0x39dbed3a2bd333467115de45665cc57f813c4571,0x07ebb29a38fbcb41563817e5e19f2cec619c90d2,' + NEWEST.ca);
ok(r.status === 200 && r.json.tokens.source.startsWith('caller-list') && r.json.chains[0].txLookup === 'cache', 'busy with tokens= list (balances on-chain, first tx from D1 cache) ' + r.ms + ' ms', r.json && r.json.tokens);
const EMPTY = '0x' + randomBytes(20).toString('hex');
r = await call('GET', '/api/scan?address=' + EMPTY);
ok(r.status === 200 && r.json.status === 'SEALED' && r.json.grade === 'A' && r.json.score === 100 && r.json.valueAtRiskUsd === 0 && r.json.publicKey === null, 'scan empty → SEALED A', r.json);
r = await call('GET', '/api/scan?address=0x07ebb29a38fbcb41563817e5e19f2cec619c90d2');
ok(r.status === 200 && r.json.status === 'CONTRACT' && r.json.chains[0].kind === 'contract' && r.json.valueAtRiskUsd === null, 'scan contract (BUN token) → CONTRACT', r.json && r.json.status);
r = await call('GET', '/api/scan?address=0x123');
ok(r.status === 400 && code(r) === 'bad_address', 'scan bad address → 400');
r = await call('GET', '/api/scan?address=0x15D24B87794b22c283138149560136fce2E0aCA1');
ok(r.status === 400 && code(r) === 'bad_checksum', 'scan wrong checksum → 400', r.json);
const PONSDEP = '0xb9f5f4ea1af1f5d3678470eb98e8fbdcadeb24b0';          // Pons token deployer
r = await call('GET', '/api/scan?address=' + PONSDEP);
ok(r.status === 200 && r.json.status && r.json.grade, 'scan Pons deployer → ' + (r.json && r.json.status + ' ' + r.json.grade) + ' (' + r.ms + ' ms)', r.json && r.json.error);

// ---------- recover + exposure ----------
r = await call('GET', '/api/recover?chain=4663&tx=' + s.publicKey.tx.hash);
ok(r.status === 200 && r.json.publicKey === s.publicKey.publicKey && r.json.match, 'recover by tx hash');
r = await call('GET', '/api/recover?chain=1&tx=0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060');
ok(r.status === 200 && r.json.match && r.json.tx.type === 0 && r.json.tx.txHashMatch, 'recover: 2015 pre-EIP-155 Ethereum tx', r.json);
r = await call('GET', '/api/exposure?addresses=' + [BUSY, EMPTY, '0x07ebb29a38fbcb41563817e5e19f2cec619c90d2'].join(','));
ok(r.status === 200 && r.json.items.map((x) => x.exposed).join() === 'true,false,false' && r.json.items[2].kind === 'contract', 'exposure list', r.json);

// ---------- token ----------
const BUN = '0x07ebb29a38fbcb41563817e5e19f2cec619c90d2';
r = await call('GET', '/api/token?ca=' + BUN);
let t = r.json;
ok(r.status === 200 && t.pons.isPons && t.pons.quote && t.pons.feeRecipient && typeof t.pons.creatorTaxBps === 'number' && t.pons.stage, 'token BUN: Pons panel live (stage ' + (t.pons && t.pons.stage) + ', tax ' + (t.pons && t.pons.creatorTaxBps) + ' bps, fee ' + (t.pons && t.pons.feeRecipient && t.pons.feeRecipient.type) + ')', t);
ok(t.market.priceUsd > 0 && t.market.liquidityUsd > 0 && t.totalSupply, 'token BUN: market ($' + t.market.priceUsd + ', liq $' + t.market.liquidityUsd + ')');
// real recent BUN receivers from Transfer logs (public RPC), plus the deployer and an empty address
const rpcj = async (method, params) => (await (await fetch('https://robinhood-rpc.publicnode.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
const logs = [];
for (let b = HEAD.block - 30000; b < HEAD.block && logs.length < 60; b += 2000) {
  const j = await (await fetch('https://robinhood.daybreak-rpc.network', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{ address: BUN, fromBlock: '0x' + b.toString(16), toBlock: '0x' + (b + 1999).toString(16), topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'] }] }) })).json();
  if (Array.isArray(j.result)) logs.push(...j.result);
}
const recv = [...new Set(logs.map((l) => '0x' + l.topics[2].slice(26)))].slice(0, 20);
console.log('     BUN receivers from the last 20k blocks:', recv.length);
const holders = [...new Set([t.pons.deployer, ...recv, EMPTY].filter(Boolean))];
r = await call('GET', '/api/token?ca=' + BUN + '&holders=' + holders.join(','));
ok(r.status === 200 && Array.isArray(r.json.holders) && r.json.holders.length >= 1 && r.json.holdersUnread.length === 0 && !r.json.partial && r.json.holdersSource.startsWith('caller-list') && r.json.metrics.exposedPct != null && r.json.holders.every((h, i) => i === 0 || Number(h.balance) <= Number(r.json.holders[i - 1].balance)), 'token BUN with holders list (labels ' + (r.json.holders || []).map((h) => h.labels.join('+') + ':' + h.status).join(' ') + ')', r.json && r.json.metrics);
r = await call('GET', '/api/token?ca=' + NEWEST.ca);
ok(r.status === 200 && r.json.pons.isPons && r.json.pons.creatorTaxBps === NEWEST.taxBps, 'token newest launch ' + NEWEST.symbol + ' (read live, tax matches feed)', r.json && (r.json.error || r.json.pons));
const WETH = '0x0bd7d308f8e1639fab988df18a8011f41eacad73';
r = await call('GET', '/api/token?ca=' + WETH);
ok(r.status === 200 && r.json.pons.isPons === false && r.json.flags.some((f) => f.code === 'not_pons') && r.json.symbol, 'non-Pons token (WETH ' + (r.json && r.json.symbol) + ')', r.json && (r.json.error || r.json.pons));
r = await call('GET', '/api/token?ca=' + BUSY);
ok(r.status === 404 && code(r) === 'not_a_token', 'token = EOA → 404');

// ---------- Q-Seed ----------
r = await call('GET', '/api/seed/latest');
const P = r.json.pulse;
ok(r.status === 200 && P && V.pulse(P, null, SIGNER).seedMatch && V.pulse(P, null, SIGNER).sigValid && /Laboratory for Digitalisation/.test(P.qrngSource), 'seed latest: pulse ' + (P && P.n) + ' verifies (seed + signature)', r.json);
r = await call('GET', '/api/seed?from=0&to=' + P.n);
ok(r.status === 200 && r.json.pulses.length === P.n + 1 && r.json.pulses.every((p, i) => V.pulse(p, r.json.pulses[i - 1], SIGNER).valid), 'seed chain 0..' + P.n + ' verifies end to end');
// the pulse block hash is real
const bj = await (await fetch('https://robinhood-rpc.publicnode.com', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['0x' + P.block.toString(16), false] }) })).json();
ok(bj.result && bj.result.hash === P.blockHash, 'pulse block hash matches Robinhood Chain');
r = await call('POST', '/api/pick', { n: P.n, entries: ['alice', 'bob', 'carol', 'dave'], count: 2 });
ok(r.status === 200 && JSON.stringify(r.json.winners) === JSON.stringify(V.pick(P.seed, ['alice', 'bob', 'carol', 'dave'], 2)), 'fair pick = local recomputation', r.json);

// ---------- Q-Bind (one throwaway binding) ----------
const WKEY = randomBytes(32).toString('hex');
const WALLET = '0x' + N.bytesToHex(N.keccak_256(N.secp256k1.getPublicKey(WKEY, false).slice(1)).slice(-20));
const kp = PQ.ml_dsa65.keygen(randomBytes(32));
const sha3 = '0x' + N.bytesToHex(PQ.sha3_256(kp.publicKey));
const issued = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const sign = (m) => { const b = new TextEncoder().encode(m); const h = N.keccak_256(N.concatBytes(new TextEncoder().encode('\x19Ethereum Signed Message:\n' + b.length), b)); const g = N.secp256k1.sign(h, WKEY); return '0x' + g.toCompactHex() + (27 + g.recovery).toString(16); };
const msg = V.bindMessage({ wallet: WALLET, pqPubSha3: sha3, block: HEAD.block, blockHash: HEAD.blockHash, issued });
const body = { message: msg, walletSig: sign(msg), pqPub: '0x' + N.bytesToHex(kp.publicKey), pqSig: '0x' + N.bytesToHex(PQ.ml_dsa65.sign(new TextEncoder().encode(msg), kp.secretKey)) };
r = await call('POST', '/api/bind', body);
ok(r.status === 201 && /^qb_/.test(r.json.id) && V.statement(r.json.bindingReceipt, SIGNER).valid && V.bind(r.json.binding).valid, 'Q-Bind accepted + binding receipt + both signatures re-verify', r.json);
const BID = r.json && r.json.id;
console.log('TEST_BINDING', BID, WALLET);
r = await call('GET', '/api/bind/' + WALLET);
ok(r.json.bound && r.json.bindings[0].id === BID, 'bind lookup by wallet');
r = await call('GET', '/api/registry');
ok(r.status === 200 && r.json.items.some((x) => x.id === BID), 'registry lists it');
// a block ~40 min old, picked by its timestamp
let oldB = HEAD.block - 20000, ob = await rpcj('eth_getBlockByNumber', ['0x' + oldB.toString(16), false]);
const rate = 20000 / Math.max(1, HEAD.blockTime - parseInt(ob.timestamp, 16));
oldB = HEAD.block - Math.round(rate * 2400); ob = await rpcj('eth_getBlockByNumber', ['0x' + oldB.toString(16), false]);
console.log('     old block', oldB, 'age', HEAD.blockTime - parseInt(ob.timestamp, 16), 's');
const msg2 = V.bindMessage({ wallet: WALLET, pqPubSha3: sha3, block: oldB, blockHash: ob.hash, issued });
r = await call('POST', '/api/bind', { message: msg2, walletSig: sign(msg2), pqPub: body.pqPub, pqSig: '0x' + N.bytesToHex(PQ.ml_dsa65.sign(new TextEncoder().encode(msg2), kp.secretKey)) });
ok(r.status === 400 && code(r) === 'old_block', 'Q-Bind rejects a block older than 30 min', r.json);
r = await call('POST', '/api/bind', { ...body, pqSig: body.pqSig.slice(0, -4) + (body.pqSig.endsWith('00') ? '0101' : '0000') });
ok(r.status === 400 && (code(r) === 'bad_pq_sig' || code(r) === 'existing'), 'Q-Bind rejects a broken ML-DSA signature', r.json);

// ---------- stats, MCP, deep links ----------
r = await call('GET', '/api/stats');
ok(r.status === 200 && r.json.pulses >= 1 && r.json.launchesSeen >= 1 && r.json.bindings >= 1, 'stats', r.json);
r = await call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
ok(r.status === 200 && r.json.result.serverInfo.name === 'spynx', 'mcp initialize');
r = await call('POST', '/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
ok(r.json.result.tools.length === 5, 'mcp tools/list');
for (const [name, args] of [['scan_address', { address: BUSY }], ['token_radar', { ca: BUN }], ['launch_feed', { limit: 3 }], ['latest_seed', {}], ['verify_binding', { address: WALLET }]]) {
  r = await call('POST', '/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } });
  const sc = r.json && r.json.result && r.json.result.structuredContent;
  const v = sc && V.receipt(sc, SIGNER);
  ok(sc && !r.json.result.isError && v.valid && v.path === 'mcp:' + name, 'mcp ' + name + ' (signed result, ' + r.ms + ' ms)', r.json && (r.json.result || r.json.error));
}
r = await call('GET', '/scan/' + BUSY);
ok(r.status === 200 && /<html|<!doctype/i.test(r.text), 'deep link /scan/<address> serves a page');
r = await call('GET', '/api/nope');
ok(r.status === 404 && code(r) === 'not_found', 'unknown endpoint 404');

console.log('\ntimings (ms):'); for (const [p, st, ms] of times) console.log('  ', String(ms).padStart(5), st, p);
console.log(`\nremote ${BASE}: ${pass} passed, ${fail} failed, ${receipts} response receipts verified`);
process.exit(fail ? 1 : 0);
