// Local end-to-end test of dist/_worker.js with a fake network (no real upstreams, no secrets).
// usage: python3 -I build.py && node tests/local.test.mjs
import { call, env, net, N, addressOf, signPersonal, sqlite } from './harness.mjs';
import { randomBytes } from 'node:crypto';

const R = globalThis.SpynxRecover, V = globalThis.SpynxVerify, PQ = globalThis.SpynxPQ;
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ''); } };
const code = (r) => r.json && r.json.error && r.json.error.code;
const SIGNER = addressOf(env.SIGNER_KEY);
// every response: the receipt must verify (kit path) and recover to the signer (independent path from curve primitives)
function indepRecover(message, sig) {
  const bytes = new TextEncoder().encode(message);
  const hash = N.keccak_256(N.concatBytes(new TextEncoder().encode('\x19Ethereum Signed Message:\n' + bytes.length), bytes));
  const s = sig.replace(/^0x/, '');
  const pub = N.secp256k1.Signature.fromCompact(s.slice(0, 128)).addRecoveryBit(parseInt(s.slice(128, 130), 16) - 27).recoverPublicKey(hash).toRawBytes(false);
  return '0x' + N.bytesToHex(N.keccak_256(pub.slice(1)).slice(-20));
}
let receipts = 0;
function checkReceipt(r, name) {
  const v = V.receipt(r.text, SIGNER);
  const rc = r.json && r.json.receipt;
  const body = r.text.slice(0, r.text.lastIndexOf(',"receipt":')) + '}';
  const m = rc && JSON.parse(rc.message);
  const good = v.valid && rc && indepRecover(rc.message, rc.signature) === SIGNER && m.body === '0x' + N.bytesToHex(N.keccak_256(new TextEncoder().encode(body)));
  ok(good, 'receipt ' + name, v);
  if (good) receipts++;
}
async function get(p, opts) { const r = await call('GET', p, opts); if (r.json) checkReceipt(r, p); return r; }
async function post(p, body, opts = {}) { const r = await call('POST', p, { body, ...opts }); if (r.json && !p.startsWith('/mcp')) checkReceipt(r, 'POST ' + p); return r; }

// ---------------- fake chain ----------------
let NOW = 1797880000;                                   // engine clock (seconds) — Date.now is faked below
const realNow = Date.now;
Date.now = () => NOW * 1000 + (realNow() % 1000);
const HEAD0 = 143500000, FIRST_BLOCK = 98765432;
const head = () => HEAD0 + (NOW - 1797880000) * 4;
const blockHash = (n) => '0x' + N.bytesToHex(N.keccak_256(new TextEncoder().encode('block' + n)));
const blockTime = (n) => 1797880000 - Math.round((head() - n) / 4) + (NOW - 1797880000);
const pk = (k) => k.toString(16).padStart(64, '0');
const BUSY_KEY = pk(0xb05eb1n), BUSY = addressOf(BUSY_KEY);
const EMPTY = '0x' + randomBytes(20).toString('hex');
const RICH = '0x' + randomBytes(20).toString('hex');                   // sealed, holds ETH
const CONTRACT = '0x' + 'c0'.repeat(20);
const DELEG_KEY = pk(0xde1en), DELEG = addressOf(DELEG_KEY);
const TOKEN = '0x' + '70'.repeat(20), NONPONS = '0x' + '71'.repeat(20), POOL = '0x' + '90'.repeat(20), DEPLOYER = '0x' + 'd0'.repeat(20), FEETO = '0x' + 'fe'.repeat(20);
const HOLDER_EXPOSED = BUSY, HOLDER_SEALED = '0x' + '5e'.repeat(20);
// a real signed EIP-1559 tx from BUSY (nonce 0) in FIRST_BLOCK
function signedTx(privHex, { nonce = 0, chainId = 4663, block = FIRST_BLOCK, type = 2 } = {}) {
  const b = (x) => (x === 0n ? new Uint8Array(0) : N.hexToBytes(x.toString(16).padStart(x.toString(16).length + (x.toString(16).length % 2), '0')));
  const f = { chainId: BigInt(chainId), nonce: BigInt(nonce), tip: 1000000n, fee: 20000000n, gas: 21000n, to: '0x' + '11'.repeat(20), value: 12345n };
  const unsigned = [b(f.chainId), b(f.nonce), b(f.tip), b(f.fee), b(f.gas), N.hexToBytes(f.to.slice(2)), b(f.value), new Uint8Array(0), []];
  const h = N.keccak_256(N.concatBytes(Uint8Array.of(type), R.rlpEncode(unsigned)));
  const sig = N.secp256k1.sign(h, privHex);
  const raw = N.concatBytes(Uint8Array.of(type), R.rlpEncode([...unsigned, b(BigInt(sig.recovery)), b(sig.r), b(sig.s)]));
  const hx = (x) => '0x' + x.toString(16);
  return { type: '0x2', chainId: hx(f.chainId), nonce: hx(f.nonce), maxPriorityFeePerGas: hx(f.tip), maxFeePerGas: hx(f.fee), gas: hx(f.gas), to: f.to, value: hx(f.value),
    input: '0x', accessList: [], v: hx(BigInt(sig.recovery)), yParity: hx(BigInt(sig.recovery)), r: hx(sig.r), s: hx(sig.s), hash: '0x' + N.bytesToHex(N.keccak_256(raw)),
    from: addressOf(privHex), blockNumber: hx(BigInt(block)), blockHash: blockHash(block), transactionIndex: '0x0' };
}
const TX1 = signedTx(BUSY_KEY);
const TX_OTHER = signedTx(DELEG_KEY, { block: FIRST_BLOCK + 5 });
const TX_OP = { ...signedTx(DELEG_KEY), type: '0x7e', hash: '0x' + 'ab'.repeat(32) };
const TXS = { [TX1.hash]: TX1, [TX_OTHER.hash]: TX_OTHER, [TX_OP.hash]: TX_OP };
const accounts = {   // per chain: nonce, wei, code
  4663: { [BUSY]: [7, 3n * 10n ** 18n, '0x'], [DELEG]: [2, 0n, '0xef0100' + '22'.repeat(20)], [CONTRACT]: [1, 0n, '0x6080604052'], [TOKEN]: [1, 0n, '0x6080'], [NONPONS]: [1, 0n, '0x6080'], [POOL]: [1, 0n, '0x6080'], [RICH]: [0, 2n * 10n ** 18n, '0x'] },
  1: { [BUSY]: [1, 10n ** 17n, '0x'] }, 42161: {}, 8453: {},
};
const tokenBal = { [TOKEN]: { [BUSY]: 5000n * 10n ** 18n, [POOL]: 400000000n * 10n ** 18n, [DEPLOYER]: 60000000n * 10n ** 18n, [FEETO]: 1000n * 10n ** 18n, [HOLDER_SEALED]: 300000000n * 10n ** 18n } };
let archiveMisses = 0;
function rpcAnswer(chainId, url, m, params) {
  const acc = accounts[chainId] || {};
  const a = (params[0] && typeof params[0] === 'string' ? params[0] : '').toLowerCase();
  const word = (v) => '0x' + BigInt(v).toString(16).padStart(64, '0');
  switch (m) {
    case 'eth_blockNumber': return '0x' + head().toString(16);
    case 'eth_gasPrice': return '0x' + (20000000).toString(16);
    case 'eth_chainId': return '0x' + chainId.toString(16);
    case 'eth_getTransactionCount': {
      const tag = params[1];
      if (tag !== 'latest') {
        if (!url.includes('drpc')) throw new Error('Archive requests require a personal token');
        if (archiveMisses-- > 0) throw new Error('historical state abc is not available');
        const bn = parseInt(tag, 16);
        if (a === BUSY && chainId === 4663) return bn >= FIRST_BLOCK ? '0x1' : '0x0';
        return '0x0';
      }
      return '0x' + ((acc[a] || [0])[0]).toString(16);
    }
    case 'eth_getBalance': return '0x' + ((acc[a] || [0, 0n])[1]).toString(16);
    case 'eth_getCode': return (acc[a] || [0, 0n, '0x'])[2];
    case 'eth_getBlockByNumber': {
      const n = params[0] === 'latest' ? head() : parseInt(params[0], 16);
      if (n > head()) return null;
      const txs = n === FIRST_BLOCK && chainId === 4663 ? [TX_OTHER, TX1] : [];
      return { number: '0x' + n.toString(16), hash: blockHash(n), timestamp: '0x' + blockTime(n).toString(16), baseFeePerGas: '0x1312d00', transactions: params[1] ? txs : txs.map((t) => t.hash) };
    }
    case 'eth_getTransactionByHash': return chainId === 4663 ? TXS[params[0].toLowerCase()] || null : null;
    case 'eth_call': {
      if (!params[0].to) {   // the engine's code probe (init code, never deployed): extcodesize + first 23 bytes per address
        const addrs = [...params[0].data.matchAll(/73([0-9a-f]{40})3b61/g)].map((x) => '0x' + x[1]);
        return '0x' + addrs.map((x) => { const c = rpcAnswer(chainId, url, 'eth_getCode', [x, 'latest']).slice(2); return (c.length / 2).toString(16).padStart(64, '0') + c.slice(0, 46).padEnd(64, '0'); }).join('');
      }
      const to = params[0].to.toLowerCase(), data = params[0].data;
      if (to === '0xca11bde05977b3631167028862be2a173976ca11') {   // Multicall3.aggregate3, decoded/encoded independently of the engine
        if (!data.startsWith('0x82ad56cb')) throw new Error('execution reverted');
        const h = data.slice(10), wd = (o) => BigInt('0x' + h.slice(o * 2, o * 2 + 64));
        const n = Number(wd(32)), res = [];
        for (let k = 0; k < n; k++) {
          const e = 64 + Number(wd(64 + 32 * k)), tgt = '0x' + h.slice(e * 2 + 24, e * 2 + 64), bo = e + Number(wd(e + 64)), len = Number(wd(bo));
          const cd = '0x' + h.slice((bo + 32) * 2, (bo + 32 + len) * 2);
          try { res.push([true, rpcAnswer(chainId, url, 'eth_call', [{ to: tgt, data: cd }, 'latest'])]); }
          catch (err) { if (/rate limit/i.test(err.message)) throw err; res.push([false, '0x']); }   // an endpoint failure fails the whole request
        }
        const W = (v) => BigInt(v).toString(16).padStart(64, '0');
        const parts = res.map(([okv, d]) => { const x = d.slice(2); return W(okv ? 1 : 0) + W(64) + W(x.length / 2) + x.padEnd(Math.ceil(x.length / 64) * 64, '0'); });
        let off = 32 * res.length, heads = '';
        for (const x of parts) { heads += W(off); off += x.length / 2; }
        return '0x' + W(32) + W(res.length) + heads + parts.join('');
      }
      if (to === TOKEN || to === NONPONS) {
        if (data === '0x18160ddd') return word(10n ** 27n);
        if (data === '0x313ce567') return word(18);
        if (data === '0x95d89b41' || data === '0x06fdde03') { const s = to === TOKEN ? 'TCAT' : 'WRAP'; return '0x' + word(32).slice(2) + word(s.length).slice(2) + N.bytesToHex(new TextEncoder().encode(s)).padEnd(64, '0'); }
        if (data.startsWith('0x70a08231')) { const who = '0x' + data.slice(-40); if (badHolders.has(who) || badHolders.has('*')) throw new Error('rate limit exceeded'); return word(((tokenBal[to] || {})[who]) || 0n); }
      }
      return '0x';
    }
  }
  throw new Error('unknown method ' + m);
}
const RPC_CHAIN = [['robinhood', 4663], ['ethereum', 1], ['eth.', 1], ['arbitrum', 42161], ['arb1', 42161], ['base', 8453]];
const LAUNCH = (ca, sym, created, extra = {}) => ({ address: ca, name: sym + ' coin', symbol: sym, protocol: 'v2', stage: 'graduated', artwork: 'ipfs://bafybeib2aspxbl443kxnvf5vuhq6pfcfeotm5pcw66sy25qlhodwpsjdsq',
  deployer: DEPLOYER, createdAt: created, lastTradeAt: created + 5, quote: { address: '0x0000000000000000000000000000000000000000', symbol: 'ETH', decimals: 18, isNative: true }, priceUsd: 0.002, marketCapUsd: 2000000,
  volumeUsd: 15000, tradeCount: 321, creatorTaxBps: 250, buybackEnabled: false, buybackLockedPct: null, fees: { recipient: 'creator', creatorRecipient: FEETO, distributor: null },
  socials: { twitter: 'https://x.com/t', telegram: null, website: null }, factory: '0x' + 'fa'.repeat(20), curve: null, pool: POOL, poolId: null, launchedBlock: 100, decimals: 18, totalSupply: 1000000000, graduatedAt: created, quoteUsd: 2950, ...extra });
const LIST = [LAUNCH(TOKEN, 'TCAT', 1797879000), LAUNCH('0x' + '72'.repeat(20), 'CURVY', 1797879500, { stage: 'curve', creatorTaxBps: 0, volumeUsd: 50, quote: { symbol: 'USDG', address: '0x' + '55'.repeat(20), decimals: 6, isNative: false } }),
  LAUNCH('0x' + '73'.repeat(20), 'OLD', 1797870000, { creatorTaxBps: 100 })];
let qrngUp = true, qrngCalls = 0, slowPublicnode = 0, downPublicnode = false;
// strictRpc: the endpoints behave like they do from Cloudflare on a bad minute (22 Dec): publicnode rate-limits batches over 20
// and every 2nd batch, daybreak refuses > 20, drpc > 3, the official RPC answers 429 to batches; badHolders: balanceOf for these
// holders always fails with a rate-limit error (all endpoints)
let strictRpc = false, pnBatches = 0, badHolders = new Set(), dexDown = false, geckoDown = false, pairsCalls = 0;
net.handler = async (url, opts) => {
  if (url.includes('publicnode.com')) { if (downPublicnode) return new Response('bad gateway', { status: 502 }); if (slowPublicnode) await new Promise((res) => setTimeout(res, slowPublicnode)); }
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  if (/blockscout\.com/.test(url)) return new Response('<!DOCTYPE html><title>Just a moment...</title>', { status: 403, headers: { 'content-type': 'text/html' } });
  if (url.startsWith('https://ponsfamily.com/api/launches/')) { const ca = url.split('/').pop().toLowerCase(); const L = LIST.find((x) => x.address === ca); return L ? json(L) : json({ error: 'Unknown token.' }, 404); }
  if (url.startsWith('https://ponsfamily.com/api/launches')) { const u = new URL(url); const s = u.searchParams.get('sort'); return json({ items: s === 'newest' ? [...LIST].sort((x, y) => y.createdAt - x.createdAt) : LIST, nextCursor: s === 'newest' ? '1797870000.0x7373' : '3', pricedInUsd: true }); }
  // DexScreener rate-limits the Workers egress at times (429, error 1015): the engine must fall back to GeckoTerminal
  if (dexDown && url.startsWith('https://api.dexscreener.com/')) return new Response('error code: 1015', { status: 429 });
  if (geckoDown && url.startsWith('https://api.geckoterminal.com/')) return new Response('{"status":"429","error":"Rate Limited"}', { status: 429 });
  if (url.startsWith('https://api.geckoterminal.com/api/v2/networks/robinhood/tokens/multi/')) return json({ data: url.toLowerCase().includes(TOKEN.slice(2).toLowerCase()) ? [{ id: 'robinhood_' + TOKEN, type: 'token', attributes: { address: TOKEN, symbol: 'TCAT', price_usd: '0.0022', fdv_usd: '2200', market_cap_usd: null, total_reserve_in_usd: '2900.5', volume_usd: { h24: '555.5' } } }] : [] });
  // OLD (0x73…) gets an unbelievable 24 h volume (> 50× its market cap): the engine must drop it
  if (url.startsWith('https://api.dexscreener.com/tokens/v1/robinhood/') && url.includes('73'.repeat(20))) return json([{ chainId: 'robinhood', dexId: 'uniswap', pairAddress: '0x' + '74'.repeat(20), baseToken: { address: '0x' + '73'.repeat(20), symbol: 'OLD' }, priceUsd: '0.002', liquidity: { usd: 9000 }, volume: { h24: 5e9 }, priceChange: { h1: 0, h24: 2 }, marketCap: 2000000 }].concat(url.includes(TOKEN.slice(2)) ? [{ chainId: 'robinhood', dexId: 'uniswap', pairAddress: POOL, baseToken: { address: TOKEN, symbol: 'TCAT' }, priceUsd: '0.0021', liquidity: { usd: 3000 }, volume: { h24: 777 }, priceChange: { h1: 1, h24: -5 }, marketCap: 2100000 }] : []));
  if (url.startsWith('https://api.dexscreener.com/tokens/v1/robinhood/')) return json(url.includes(TOKEN.slice(2)) ? [{ chainId: 'robinhood', dexId: 'uniswap', pairAddress: POOL, baseToken: { address: TOKEN, symbol: 'TCAT' }, priceUsd: '0.0021', liquidity: { usd: 3000 }, volume: { h24: 777 }, priceChange: { h1: 1, h24: -5 }, txns: { h24: { buys: 3, sells: 4 } }, marketCap: 2100000, url: 'https://dexscreener.com/robinhood/x' }] : []);
  // all pairs of one token: TCAT has its main pool (base), a second pair where it is the QUOTE (buys/sells swap), the main pool listed
  // twice (counted once) and a pair on another chain (ignored) → 777 + 223 = 1000 USD, liquidity 3000 + 1000 = 4000, 2 pairs
  if (url.startsWith('https://api.dexscreener.com/token-pairs/v1/robinhood/')) {
    pairsCalls++;
    const ca = url.split('/').pop().toLowerCase();
    const main = { chainId: 'robinhood', dexId: 'uniswap', pairAddress: POOL, baseToken: { address: TOKEN, symbol: 'TCAT' }, quoteToken: { address: '0x' + '0e'.repeat(20), symbol: 'WETH' }, priceUsd: '0.0021', liquidity: { usd: 3000 }, volume: { h24: 777 }, priceChange: { h1: 1, h24: -5 }, txns: { h24: { buys: 3, sells: 4 } }, marketCap: 2100000, url: 'https://dexscreener.com/robinhood/x' };
    if (ca === TOKEN) return json([main, { chainId: 'robinhood', dexId: 'ramses', pairAddress: '0x' + '91'.repeat(20), baseToken: { address: '0x' + '92'.repeat(20), symbol: 'MEME' }, quoteToken: { address: TOKEN, symbol: 'TCAT' }, priceUsd: '1', liquidity: { usd: 1000 }, volume: { h24: 223 }, txns: { h24: { buys: 10, sells: 1 } } }, { ...main }, { ...main, chainId: 'base', pairAddress: '0x' + '93'.repeat(20), volume: { h24: 99999 } }]);
    if (ca === '0x' + '73'.repeat(20)) return json([{ chainId: 'robinhood', dexId: 'uniswap', pairAddress: '0x' + '74'.repeat(20), baseToken: { address: ca, symbol: 'OLD' }, quoteToken: { address: '0x' + '0e'.repeat(20) }, priceUsd: '0.002', liquidity: { usd: 9000 }, volume: { h24: 5e9 }, priceChange: { h1: 0, h24: 2 }, marketCap: 2000000 }]);
    return json([]);
  }
  if (url.startsWith('https://api.coinbase.com/')) return json({ data: { amount: '2950.5' } });
  if (url.startsWith('https://api.routescan.io/')) {
    const a = new URL(url).searchParams.get('address');
    return json({ status: '1', message: 'OK', result: a === BUSY ? [{ hash: '0x' + 'e1'.repeat(32), blockNumber: '20000000', timeStamp: '1700000000', from: BUSY, nonce: '0' }] : [] });
  }
  if (url.startsWith('https://lfdr.de/qrng_api/')) { qrngCalls++; return qrngUp ? json({ length: 32, qrn: randomBytes(32).toString('hex') }) : json({ error: 'Failed to read device' }, 500); }
  for (const [k, id] of RPC_CHAIN) if (url.includes(k) && /rpc|drpc|publicnode|daybreak|mainnet\.base|arbitrum\.io/.test(url)) {
    const body = JSON.parse(opts.body);
    if (strictRpc && Array.isArray(body) && id === 4663) {
      if (url.includes('daybreak') && body.length > 20) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'batch too large: max 20 calls' } }, 413);
      if (url.includes('drpc') && body.length > 3) return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'batch too large' } }, 400);
      if (url.includes('rpc.mainnet.chain.robinhood.com')) return new Response('Too Many Requests', { status: 429 });
      if (url.includes('publicnode') && (body.length > 20 || ++pnBatches % 2 === 0)) return json(body.map((q) => ({ jsonrpc: '2.0', id: q.id, error: { code: -32005, message: 'Rate limit exceeded' } })));
    }
    if (strictRpc && !Array.isArray(body) && id === 4663 && url.includes('publicnode') && ++pnBatches % 2 === 0) return json({ jsonrpc: '2.0', id: body.id, error: { code: -32005, message: 'Rate limit exceeded' } }, 429);
    const one = (q) => { try { return { jsonrpc: '2.0', id: q.id, result: rpcAnswer(id, url, q.method, q.params) }; } catch (e) { return { jsonrpc: '2.0', id: q.id, error: { code: -32000, message: e.message } }; } };
    return json(Array.isArray(body) ? body.map(one) : one(body));
  }
  throw new Error('unexpected fetch ' + url);
};

// ================= tests =================
let r = await get('/api/health');
ok(r.status === 200 && r.json.ok && r.json.signer === SIGNER && r.json.db === 'ok', 'health', r.json);
ok(r.headers.get('x-robots-tag') === 'noindex' && r.headers.get('access-control-allow-origin') === '*', 'pages.dev noindex + CORS');
r = await get('/api/receipts/signer');
ok(r.json.address === SIGNER, 'signer endpoint');

r = await get('/api/chain');
ok(r.status === 200 && r.json.block === head() && r.json.blockHash === blockHash(head()) && r.json.gasGwei === 0.02 && r.json.ethUsd === 2950.5 && r.json.ethUsdSource === 'coinbase', 'chain', r.json);

// ---- hedged RPC: a slow endpoint is raced by the next one; a dead one is skipped ----
NOW += 10; slowPublicnode = 2500;
let t0 = realNow(); r = await get('/api/chain');
ok(r.status === 200 && r.json.block === head() && realNow() - t0 < 2000, 'slow publicnode → next RPC answers first (' + (realNow() - t0) + ' ms)', r.json);
slowPublicnode = 0; downPublicnode = true; NOW += 10;
r = await get('/api/chain');
ok(r.status === 200 && r.json.block === head(), 'publicnode down → next RPC', r.json);
downPublicnode = false; NOW += 10;

// ---- scan: busy (exposed; Blockscout 403 → archive search; Ethereum via Routescan) ----
archiveMisses = 2;
r = await get('/api/scan?address=' + BUSY);
let s = r.json;
ok(r.status === 200 && s.status === 'EXPOSED' && s.exposed && s.exposedOn.join() === '4663,1', 'scan busy exposed', s && { status: s.status, on: s.exposedOn, errors: s.errors });
const rh = s.chains.find((c) => c.chainId === 4663), eth = s.chains.find((c) => c.chainId === 1);
ok(rh.nonce === 7 && rh.balance === '3' && rh.balanceUsd === 8851.5 && rh.kind === 'eoa' && rh.txLookup === 'rpc-archive-search', 'scan busy robinhood chain', rh);
ok(rh.firstTx && rh.firstTx.hash === TX1.hash && rh.firstTx.block === FIRST_BLOCK && rh.firstTx.nonce === 0, 'archive search finds the first tx (with 2 archive misses retried)', rh.firstTx);
ok(eth.txLookup === 'routescan' && eth.firstTx.hash === '0x' + 'e1'.repeat(32), 'ethereum first tx via routescan', eth);
ok(s.publicKey && s.publicKey.match && s.publicKey.from === BUSY && s.publicKey.tx.hash === TX1.hash && s.publicKey.tx.txHashMatch, 'public key recovered + tx hash recomputed', s.publicKey);
const truePub = '0x' + N.bytesToHex(N.secp256k1.getPublicKey(BUSY_KEY, false));
ok(s.publicKey.publicKey === truePub && R.proof(s.publicKey.publicKey, BUSY).match && s.publicKey.pubkeyKeccak.endsWith(BUSY.slice(2)), 'recovered key == real key; keccak proof', s.publicKey.publicKey);
ok(s.valueUsd === 9156.55 && s.valueAtRiskUsd === 9156.55 && s.grade === 'E' && s.score === 55 - 14, 'grade E (exposed, $9k at risk incl. $10 of tokens)', { v: s.valueUsd, g: s.grade, sc: s.score });
ok(s.firstTx && s.firstTx.chainId === 1, 'overall first tx = earliest (Ethereum)', s.firstTx);
ok(s.tokens.source === 'rpc:pons-top40' && s.tokens.complete === false && s.tokens.items.length === 1 && s.tokens.items[0].symbol === 'TCAT' && s.tokens.items[0].priceSource === 'pons', 'tokens fallback: Pons top list via RPC', s.tokens);
ok(s.notes.some((n) => /Blockscout not reachable/.test(n)) && !s.partial, 'note about Blockscout', s.notes);
ok(s.subrequests <= 46, 'subrequest budget respected', s.subrequests);
// D1 first-tx cache: a different query (tokens=) skips the archive search
const before = net.calls.filter((u) => u.includes('drpc')).length;
r = await get('/api/scan?address=' + BUSY + '&tokens=' + TOKEN + ',' + NONPONS);
s = r.json;
ok(s.chains[0].txLookup === 'cache' && s.chains[0].firstTx.hash === TX1.hash && net.calls.filter((u) => u.includes('drpc')).length === before, 'first tx from the D1 cache (no archive search)', s.chains[0]);
ok(s.tokens.source === 'caller-list, balances read on-chain' && s.tokens.items.length === 1 && s.tokens.items[0].balance === '5000', 'tokens= caller list re-read on-chain', s.tokens);
ok(sqlite.prepare('SELECT COUNT(*) AS n FROM firsttx').get().n === 2, 'firsttx rows stored (Robinhood + Ethereum, hash keys)');
ok(!JSON.stringify(sqlite.prepare('SELECT * FROM firsttx').all()).includes(BUSY.slice(2)), 'firsttx table does not store the address');

// sealed: empty, and holding ETH
r = await get('/api/scan?address=' + EMPTY);
ok(r.json.status === 'SEALED' && r.json.grade === 'A' && r.json.score === 100 && r.json.valueAtRiskUsd === 0 && r.json.publicKey === null && r.json.firstTx === null, 'scan empty → SEALED A', r.json);
r = await get('/api/scan?address=' + RICH);
ok(r.json.status === 'SEALED' && r.json.valueUsd === 5901 && r.json.valueAtRiskUsd === 0 && r.json.reasons.some((x) => /first outgoing transaction will publish/.test(x)), 'scan sealed with ETH', r.json.reasons);
// contract
r = await get('/api/scan?address=' + CONTRACT);
ok(r.json.status === 'CONTRACT' && r.json.grade === 'B' && r.json.valueAtRiskUsd === null && r.json.chains[0].kind === 'contract' && !r.json.chains[0].exposed, 'scan contract', r.json);
// 7702 delegated (exposed; no tx found anywhere → browser)
r = await get('/api/scan?address=' + DELEG);
let c0 = r.json.chains[0];
ok(r.json.status === 'EXPOSED' && c0.kind === 'delegated-7702' && c0.delegate === '0x' + '22'.repeat(20) && r.json.reasons.some((x) => /7702/.test(x)), 'scan 7702 delegated', r.json);
ok(c0.txLookup === 'browser' && r.json.publicKey === null, 'no tx found → txLookup browser, publicKey null', c0);
// caller names a tx (browser fallback)
r = await get('/api/scan?address=' + DELEG + '&tx=' + TX_OTHER.hash + '&txChain=4663');
ok(r.json.publicKey && r.json.publicKey.match && r.json.publicKey.from === DELEG, 'scan with &tx= recovers the key', r.json.publicKey);
r = await get('/api/scan?address=' + EMPTY + '&tx=' + TX_OTHER.hash + '&txChain=4663');
ok(r.json.publicKey === null && r.json.notes.some((n) => /not sent by this address/.test(n)), 'tx of someone else is refused', r.json.notes);
// bad input
r = await get('/api/scan?address=0x123');
ok(r.status === 400 && code(r) === 'bad_address', 'bad address 400');
r = await get('/api/scan');
ok(r.status === 400 && code(r) === 'bad_address', 'missing address 400');
const cs = R.checksum(BUSY), wrong = cs.slice(0, 2) + (cs[2] === cs[2].toUpperCase() ? cs[2].toLowerCase() : cs[2].toUpperCase()) + cs.slice(3);
r = await get('/api/scan?address=' + (/[a-f]/.test(cs[2].toLowerCase()) ? wrong : '0x' + BUSY.slice(2, 10).toUpperCase() + BUSY.slice(10)));
ok(r.status === 400 && code(r) === 'bad_checksum', 'wrong EIP-55 checksum 400', r.json);
r = await get('/api/scan?address=' + cs);
ok(r.status === 200 && r.json.address === BUSY, 'valid checksum accepted');
r = await get('/api/scan?address=0x' + EMPTY.slice(2).toUpperCase());
ok(r.status === 200, 'all-uppercase accepted');
r = await get('/api/scan?address=' + BUSY + '&tx=0xzz');
ok(r.status === 400 && code(r) === 'bad_request', 'bad tx param');

// ---- recover ----
r = await get('/api/recover?chain=4663&tx=' + TX1.hash);
ok(r.status === 200 && r.json.publicKey === truePub && r.json.match && r.json.tx.txHashMatch, 'recover endpoint', r.json);
r = await get('/api/recover?chain=4663&tx=' + TX_OP.hash);
ok(r.status === 422 && code(r) === 'cannot_recover', 'chain-internal tx type → 422', r.json);
r = await get('/api/recover?chain=4663&tx=0x' + '00'.repeat(32));
ok(r.status === 404, 'unknown tx → 404', r.json);
r = await get('/api/recover?chain=999&tx=' + TX1.hash);
ok(r.status === 400 && code(r) === 'bad_chain', 'bad chain');

// ---- exposure ----
r = await get('/api/exposure?addresses=' + [BUSY, EMPTY, CONTRACT, DELEG].join(','));
ok(r.status === 200 && r.json.items.map((x) => x.exposed).join() === 'true,false,false,true' && r.json.items[2].kind === 'contract' && r.json.exposed === 2, 'exposure list', r.json);
r = await get('/api/exposure?addresses=' + Array.from({ length: 61 }, (_, i) => '0x' + i.toString(16).padStart(40, '0')).join(','));
ok(r.status === 400, 'exposure > 60 → 400');

// ---- many calls under rate limits (22 Dec: holders=50 / tokens=18 failed as one big batch) ----
{
  strictRpc = true; NOW += 10;
  const filler = (n, seed) => Array.from({ length: n }, (_, i) => '0x' + (seed + i).toString(16).padStart(40, '0'));
  const known = [POOL, HOLDER_SEALED, DEPLOYER, BUSY, FEETO];
  const h50 = [...known, ...filler(45, 0x5000)];
  let tr = await get('/api/token?ca=' + TOKEN + '&holders=' + h50.join(','));
  ok(tr.status === 200 && tr.json.holders && tr.json.holders.length === 5 && tr.json.holdersUnread.length === 0 && !tr.json.partial && tr.json.holders[0].address === POOL
    && tr.json.holders.every((h) => h.status), 'holders=50 under rate limits → all read (chunked + retried)', { holders: tr.json.holders && tr.json.holders.length, errors: tr.json.errors });
  const t25 = [TOKEN, NONPONS, ...filler(23, 0x6000)];
  let sr = await get('/api/scan?address=' + BUSY + '&tokens=' + t25.join(','));
  ok(sr.status === 200 && sr.json.tokens.items.length === 1 && sr.json.tokens.items[0].balance === '5000' && sr.json.tokens.unread.length === 0 && sr.json.tokens.complete === true
    && !sr.json.errors.some((e) => /tokens/i.test(e)), 'tokens=25 under rate limits → all read', { tokens: sr.json.tokens, errors: sr.json.errors });
  // one holder can never be read: the rest is shown, the unread one is listed, the answer says partial and is not edge-cached
  const bad = '0x' + '5b'.repeat(20); badHolders = new Set([bad]); NOW += 10;
  tr = await get('/api/token?ca=' + TOKEN + '&holders=' + [...known, bad].join(','));
  ok(tr.status === 200 && tr.json.holders.length === 5 && tr.json.holdersUnread.join() === bad && tr.json.partial === true && tr.json.errors.some((e) => /1 of 6 balances could not be read/.test(e))
    && tr.json.flags.some((f) => f.code === 'holders_partial') && /no-store/.test(tr.headers.get('cache-control')), 'one unreadable holder → partial + holdersUnread + error + no-store', { u: tr.json.holdersUnread, e: tr.json.errors, cc: tr.headers.get('cache-control') });
  // no holder balance readable → holders null with an explicit error (not a silent null)
  badHolders = new Set(['*']); NOW += 10;
  tr = await get('/api/token?ca=' + TOKEN + '&holders=' + filler(30, 0x7000).join(','));
  ok(tr.status === 200 && tr.json.holders === null && tr.json.holdersUnread.length === 30 && tr.json.partial === true && tr.json.errors.some((e) => /30 of 30 balances could not be read/.test(e))
    && tr.json.flags.some((f) => f.code === 'holders_unread' && /could not be read/.test(f.text)), 'no holder readable → null + explicit error', { e: tr.json.errors });
  // tokens: an unreadable balance is listed in tokens.unread and reported
  sr = await get('/api/scan?address=' + EMPTY + '&tokens=' + [TOKEN, NONPONS, ...filler(3, 0x8000)].join(','));
  ok(sr.status === 200 && sr.json.tokens.unread.join() === [TOKEN, NONPONS].join() && sr.json.tokens.complete === false && sr.json.partial === true && sr.json.errors.some((e) => /2 of 5 balances could not be read/.test(e)), 'tokens unreadable → tokens.unread + error', { t: sr.json.tokens, e: sr.json.errors });
  // exposure of 50 addresses under the same limits
  r = await get('/api/exposure?addresses=' + [BUSY, EMPTY, CONTRACT, DELEG, ...filler(46, 0x9000)].join(','));
  ok(r.status === 200 && r.json.items.length === 50 && r.json.unread.length === 0 && !r.json.partial && r.json.items.slice(0, 4).map((x) => x.exposed).join() === 'true,false,false,true', 'exposure ×50 under rate limits', { unread: r.json.unread, e: r.json.errors });
  strictRpc = false; badHolders = new Set(); NOW += 10;
}

// ---- token ----
r = await get('/api/token?ca=' + TOKEN + '&holders=' + [POOL, HOLDER_SEALED, DEPLOYER, BUSY, FEETO, EMPTY].join(','));
let t = r.json;
ok(r.status === 200 && t.symbol === 'TCAT' && t.totalSupply === '1000000000' && t.pons.isPons && t.pons.creatorTaxBps === 250 && t.pons.feeRecipient.type === 'creator' && t.pons.feeRecipient.address === FEETO, 'token: Pons panel read live', t.pons);
ok(t.pons.quote.symbol === 'ETH' && t.pons.deployer === DEPLOYER && t.pons.url === 'https://ponsfamily.com/launchpad/' + TOKEN && t.buy === t.pons.url, 'token: quote, deployer, buy link from CA');
ok(t.market.priceUsd === 0.002 && t.market.liquidityUsd === 4000 && t.market.liqUsd === 4000 && t.market.vol24hUsd === 1000 && t.market.volScope === 'all pairs' && t.market.pairs === 2 && t.market.sources.liquidity === 'dexscreener', 'token market: 24 h volume and liquidity summed over all pairs (quote-side pair counted, duplicate and other chain not)', t.market);
ok(t.market.txns24h.buys === 4 && t.market.txns24h.sells === 14 && t.market.change24hPct === -5 && t.market.sources.change === 'dexscreener main pool' && t.market.mainPool.pair === POOL && t.market.mainPool.vol24hUsd === 777 && t.market.mainPool.liquidityUsd === 3000, 'token market: buys/sells summed (swapped on the quote side), price change + main pool labelled', [t.market.txns24h, t.market.mainPool, t.market.sources]);
ok(t.holdersSource.startsWith('caller-list') && t.holders.length === 5 && t.holders[0].address === POOL && t.holders[0].labels.includes('pool'), 'holders re-read on-chain, sorted, empty dropped', t.holders && t.holders.map((h) => [h.address.slice(0, 6), h.labels, h.status]));
const hb = Object.fromEntries(t.holders.map((h) => [h.address, h]));
ok(hb[DEPLOYER].labels.includes('deployer') && hb[FEETO].labels.includes('fee-recipient') && hb[BUSY].status === 'EXPOSED' && hb[HOLDER_SEALED].status === 'SEALED' && hb[POOL].status === 'CONTRACT', 'holder labels + exposure');
ok(t.metrics.exposedPct === 0.0005 && t.metrics.deployerPct === 6 && t.metrics.top10Pct === 76.0006 && t.metrics.top10PctExPools === 36.0006, 'token metrics', t.metrics);
ok(['creator_tax', 'deployer_share', 'thin_liquidity'].every((c) => t.flags.some((f) => f.code === c)) && !t.flags.some((f) => f.code === 'concentration'), 'token flags', t.flags);
r = await get('/api/token?ca=' + TOKEN);
ok(r.json.holders === null && r.json.flags.some((f) => f.code === 'holders_unread') && r.json.notes.some((n) => /Blockscout/.test(n)) && r.json.metrics.deployerPct === 6, 'token without holders list (Blockscout blocked)', r.json.flags);
r = await get('/api/token?ca=' + NONPONS);
ok(r.status === 200 && r.json.pons.isPons === false && r.json.symbol === 'WRAP' && r.json.flags.some((f) => f.code === 'not_pons') && r.json.buy === null, 'non-Pons token', r.json.pons);
r = await get('/api/token?ca=' + EMPTY);
ok(r.status === 404 && code(r) === 'not_a_token', 'EOA is not a token');
r = await get('/api/token?ca=nope');
ok(r.status === 400 && code(r) === 'bad_address', 'token bad address');

// ---- feed ----
r = await get('/api/feed?limit=2');
ok(r.status === 200 && r.json.sort === 'new' && r.json.items.length === 2 && r.json.items[0].symbol === 'CURVY' && r.json.nextCursor === '1797870000.0x7373', 'feed newest first', r.json.items.map((x) => x.symbol));
const it = r.json.items[1];
ok(it.ca === TOKEN && it.artwork === 'https://ipfs.io/ipfs/bafybeib2aspxbl443kxnvf5vuhq6pfcfeotm5pcw66sy25qlhodwpsjdsq' && it.taxBps === 250 && it.quote.symbol === 'ETH' && it.feeRecipient.type === 'creator' && it.pons === 'https://ponsfamily.com/launchpad/' + TOKEN, 'feed item normalised', it);
r = await get('/api/feed?stage=curve');
ok(r.json.items.length === 1 && r.json.items[0].symbol === 'CURVY' && r.json.filtered === 2, 'feed stage filter');
r = await get('/api/feed?quote=eth&maxTax=100');
ok(r.json.items.map((x) => x.symbol).join() === 'OLD', 'feed quote + maxTax filter', r.json.items.map((x) => x.symbol));
r = await get('/api/feed?sort=volume');
{ const by = Object.fromEntries(r.json.items.map((x) => [x.symbol, x]));
  ok(r.json.sort === 'volume' && r.json.items[0].symbol === 'TCAT' && by.TCAT.volUsd === 1000 && by.TCAT.volSource === 'dexscreener h24 · 2 pairs' && by.TCAT.volScope === 'all pairs' && by.TCAT.pairs === 2 && by.TCAT.liqUsd === 4000 && by.TCAT.changeSource === 'dexscreener main pool' && by.OLD.volUsd === null && by.CURVY.volUsd === null,
    'feed volume = DexScreener 24 h, implausible dropped, Pons volumeUsd never passed through', r.json.items.map((x) => [x.symbol, x.volUsd])); }
r = await get('/api/feed?sort=volume&minVol=500');
ok(r.json.sort === 'volume' && r.json.items.length === 1 && r.json.items[0].symbol === 'TCAT', 'feed volume + minVol (24 h)', r.json.items.map((x) => x.symbol));
// market cache: batched, at most one upstream read per CA per minute; all-pairs totals re-read every 90 s (several pairs)
const mcalls = (rx) => net.calls.filter((u) => rx.test(u)).length;
const ST = () => JSON.parse(sqlite.prepare("SELECT v FROM meta WHERE k = 'mkt|v2'").get().v);
{ NOW += 120; const b0 = mcalls(/tokens\/v1/), p0 = mcalls(/token-pairs/), n0 = mcalls(/dexscreener|geckoterminal/);
  r = await get('/api/feed?sort=volume');
  const n1 = mcalls(/dexscreener|geckoterminal/);
  ok(mcalls(/tokens\/v1/) - b0 === 1 && mcalls(/token-pairs/) - p0 === 1 && n1 - n0 === 2 && r.json.items[0].volUsd === 1000 && r.json.items[0].volAgeSec >= 120,
    'feed: one batch call (main pools) + one all-pairs read (TCAT, 2 pairs, due after 90 s); OLD (one pair) is kept current by the batch', [mcalls(/tokens\/v1/) - b0, mcalls(/token-pairs/) - p0, n1 - n0, r.json.items[0]]);
  r = await get('/api/feed?sort=new'); r = await get('/api/token?ca=' + TOKEN);
  const n2 = mcalls(/dexscreener|geckoterminal/);
  ok(n2 === n1 && r.json.market.vol24hUsd === 1000 && r.json.market.volScope === 'all pairs' && r.json.market.ageSec === 0, 'market reads are cached (no call within the minute)', [n2 - n1, r.json.market.ageSec]); }
{ NOW += 100; const p0 = mcalls(/token-pairs/), n0 = mcalls(/dexscreener|geckoterminal/);
  r = await get('/api/token?ca=' + TOKEN);
  ok(mcalls(/token-pairs/) - p0 === 1 && mcalls(/dexscreener|geckoterminal/) - n0 === 1 && r.json.market.vol24hUsd === 1000 && r.json.market.ageSec === 0, 'one token (Radar): the all-pairs read goes first and is the only market call', mcalls(/dexscreener|geckoterminal/) - n0); }
const per = () => ({ b: mcalls(/tokens\/v1/), l: mcalls(/latest\/dex/), g: mcalls(/tokens\/multi/), p: mcalls(/token-pairs/) });
const dif = (a, b) => ({ b: b.b - a.b, l: b.l - a.l, g: b.g - a.g, p: b.p - a.p });
// DexScreener refuses: the last all-pairs total is kept over GeckoTerminal's for 5 min, then GeckoTerminal's token total (all pools)
dexDown = true; NOW += 120;
{ const c0 = per();
  r = await get('/api/feed?sort=volume');
  const by = Object.fromEntries(r.json.items.map((x) => [x.symbol, x])), d = dif(c0, per());
  ok(r.json.items[0].symbol === 'TCAT' && by.TCAT.volUsd === 1000 && by.TCAT.volSource === 'dexscreener h24 · 2 pairs' && by.TCAT.volAgeSec === 120 && r.json.volUnread === false && d.b === 1 && d.l === 1 && d.g === 1 && d.p >= 1,
    'DexScreener refuses: the 2-minute-old all-pairs total is served with its age (not replaced by GeckoTerminal yet)', [by.TCAT, d]);
  const st = ST();
  ok(st.off['dexscreener|x'] && st.off['dexscreener|x'].until - NOW === 30 && st.off['dexscreener|x'].n === 1 && st.off['dexpairs|x'] && st.off['dexpairs|x'].n === 1, 'DexScreener 429 puts the batch and the pairs endpoint on a backoff for this location (D1)', st.off); }
NOW += 200;
{ const c0 = per();
  r = await get('/api/feed?sort=volume');
  const by = Object.fromEntries(r.json.items.map((x) => [x.symbol, x])), d = dif(c0, per());
  ok(r.json.items[0].symbol === 'TCAT' && by.TCAT.volUsd === 555.5 && by.TCAT.volSource === 'geckoterminal h24 · all pools' && by.TCAT.volScope === 'all pools' && by.TCAT.pairs === null && by.TCAT.volAgeSec === 0 && r.json.volUnread === false && d.b === 1 && d.l === 1 && d.g === 1,
    'after 5 min GeckoTerminal\'s token total (all pools) stands in', [by.TCAT, d]);
  ok(ST().off['dexscreener|x'].n === 2 && ST().off['dexscreener|x'].until - NOW === 60, 'second 429: 60 s', ST().off); }
r = await get('/api/token?ca=' + TOKEN);
ok(r.status === 200 && r.json.market.vol24hUsd === 555.5 && r.json.market.sources.vol24h === 'geckoterminal' && r.json.market.liquidityUsd === 2900.5 && r.json.market.volScope === 'all pools' && r.json.flags.some((f) => f.code === 'thin_liquidity' && /GeckoTerminal, all pools/.test(f.text)) && !r.json.errors.length,
  'token market falls back to GeckoTerminal (source and scope named)', [r.json.market, r.json.errors]);
{ NOW += 61; const n0 = mcalls(/dexscreener/);
  r = await get('/api/feed?sort=volume');
  ok(mcalls(/dexscreener/) > n0 && ST().off['dexscreener|x'].n === 3 && ST().off['dexscreener|x'].until - NOW === 120, 'backoff ends after 60 s (second 429), third 429: 120 s'); }
geckoDown = true; NOW += 120;
{ const c0 = per();
  r = await get('/api/feed?sort=volume');
  const by = Object.fromEntries(r.json.items.map((x) => [x.symbol, x]));
  ok(r.status === 200 && r.json.volUnread === false && by.TCAT.volUsd === 555.5 && by.TCAT.volAgeSec >= 120, 'both sources refuse: last good value served with volAgeSec, volUnread false', [r.json.volUnread, by.TCAT]);
  const n1 = mcalls(/dexscreener|geckoterminal/), d = dif(c0, per());
  r = await get('/api/token?ca=' + TOKEN);
  ok(r.status === 200 && r.json.market.vol24hUsd === 555.5 && r.json.market.ageSec >= 120 && !r.json.errors.length && mcalls(/dexscreener|geckoterminal/) === n1, 'token serves the last good market numbers with ageSec (no call while every source backs off)', [r.json.market.ageSec, r.json.errors]);
  const st = ST();
  ok(st.off['dexscreener|x'].n === 4 && st.off['dexscreener|x'].until - NOW === 120 && st.off['dexlatest|x'].n === 4 && st.off['geckoterminal|x'] && st.off['geckoterminal|x'].until - NOW === 30 && st.off['dexpairs|x'] && d.b === 1 && d.l === 1 && d.g === 1 && d.p >= 1,
    'backoff doubles to a 2 min cap; one call per source, none while backing off (GeckoTerminal not asked twice)', [st.off, d]); }
// nothing cached at all and both refuse → volUnread + a named error
sqlite.prepare("DELETE FROM meta WHERE k = 'mkt|v2'").run(); NOW += 10;
r = await get('/api/feed?sort=volume');
ok(r.status === 200 && r.json.volUnread === true && r.json.items.every((x) => x.volUsd === null), 'feed says volUnread only when nothing at all is known', [r.json.volUnread, r.json.items.map((x) => x.volUsd)]);
sqlite.prepare("DELETE FROM meta WHERE k = 'mkt|v2'").run(); NOW += 10;
r = await get('/api/token?ca=' + TOKEN);
ok(r.status === 200 && r.json.market.vol24hUsd === null && r.json.partial && r.json.errors.some((e) => /^Market data: dexscreener http 429.*dexlatest http 429.*geckot/.test(e)), 'token names both market-data refusals', r.json.errors);
geckoDown = false; dexDown = false; sqlite.prepare("DELETE FROM meta WHERE k = 'mkt|v2'").run(); NOW += 120;
r = await get('/api/feed?sort=volume');
ok(r.json.volUnread === false && r.json.items[0].volUsd === 777 && r.json.items[0].volScope === 'main pool' && r.json.items[0].volSource === 'dexscreener h24 · main pool (uniswap …9090)' && r.json.items[0].mainPool === 'uniswap …9090',
  'cold cache: the feed shows the main pool, labelled with its dex and pair, while the all-pairs reads run after the response', [r.json.volUnread, r.json.items[0]]);
r = await get('/api/feed?sort=volume');
ok(r.json.items[0].volUsd === 1000 && r.json.items[0].volScope === 'all pairs' && r.json.items[0].pairs === 2, 'next request: the all-pairs total', r.json.items[0]);
r = await get('/api/feed?cursor=bad;drop');
ok(r.status === 400, 'feed bad cursor');

// ---- Q-Seed ----
r = await get('/api/seed/latest');
let p0 = r.json.pulse;
ok(r.status === 200 && p0 && p0.n === 0 && p0.prevSeed === V.ZERO32 && r.json.currentHourHasPulse, 'pulse 0 made lazily', r.json);
ok(V.pulse(p0, null, SIGNER).valid && p0.seed === V.seedOf(p0.qrngHex, p0.blockHash, V.ZERO32) && p0.blockHash === blockHash(p0.block), 'pulse 0 verifies (seed + sig)', V.pulse(p0, null, SIGNER));
ok(/Laboratory for Digitalisation/.test(p0.qrngSource) && p0.hour === new Date(Math.floor(NOW / 3600) * 3600 * 1000).toISOString().replace('.000Z', 'Z'), 'pulse source + hour');
const q1 = qrngCalls; r = await get('/api/seed/latest');
ok(qrngCalls === q1 && r.json.make === 'exists', 'one pulse per hour');
NOW += 3600;
r = await get('/api/chain');   // any API request makes the new hour's pulse (lazy, in the background)
r = await get('/api/seed/latest');
const p1 = r.json.pulse;
ok(p1.n === 1 && p1.prevSeed === p0.seed && V.pulse(p1, p0, SIGNER).valid, 'pulse 1 chained to pulse 0', V.pulse(p1, p0, SIGNER));
NOW += 3600; qrngUp = false;
r = await get('/api/seed/latest');
ok(r.json.pulse.n === 1 && !r.json.currentHourHasPulse && r.json.make === 'qrng-down' && r.json.missedHours.length === 1 && r.json.missedHours[0].pulse === null, 'QRNG down → no pulse, the miss is listed', r.json);
const q2 = qrngCalls; r = await get('/api/seed/latest');
ok(qrngCalls === q2, 'QRNG retry waits 2 min');
NOW += 130; qrngUp = true;
r = await get('/api/seed/latest');
ok(r.json.pulse.n === 2 && r.json.pulse.prevSeed === p1.seed && r.json.currentHourHasPulse, 'QRNG back within the hour → pulse 2', r.json.pulse);
r = await get('/api/seed/1');
ok(r.json.pulse.seed === p1.seed && r.json.prevPulseSeed === p0.seed, 'seed/<n>');
r = await get('/api/seed?from=0&to=2');
ok(r.json.pulses.length === 3 && r.json.pulses.every((p, i) => V.pulse(p, r.json.pulses[i - 1], SIGNER).valid), 'seed range: whole chain verifies');
r = await get('/api/seed/99');
ok(r.status === 404, 'unknown pulse 404');
r = await get('/api/seed/abc');
ok(r.status === 400, 'bad pulse number 400');
ok(sqlite.prepare('SELECT COUNT(*) AS n FROM pulses').get().n === 3, '3 pulses stored, none pseudo-random');

// ---- Fair Pick ----
const entries = ['alice', 'bob', 'carol', 'dave', 'erin', ' ', 'frank'];
r = await post('/api/pick', { n: 1, entries, count: 3 });
const w = r.json.winners;
// independent recomputation (no kit code)
const seedB = N.hexToBytes(p1.seed.slice(2)); let rem = entries.map((e) => e.trim()).filter(Boolean).map((e, i) => ({ e, i })); const exp = [];
for (let k = 0; k < 3; k++) { const h = N.keccak_256(N.concatBytes(seedB, Uint8Array.of(k >>> 24 & 255, k >>> 16 & 255, k >>> 8 & 255, k & 255))); const j = Number(BigInt('0x' + N.bytesToHex(h)) % BigInt(rem.length)); exp.push(rem.splice(j, 1)[0]); }
ok(r.status === 200 && r.json.entries === 6 && w.length === 3 && w.every((x, k) => x.entry === exp[k].e && x.index === exp[k].i && x.k === k), 'fair pick = independent recomputation', { w, exp });
ok(JSON.stringify(V.pick(p1.seed, entries.map((e) => e.trim()).filter(Boolean), 3)) === JSON.stringify(w), 'fair pick = kit/verify.js');
r = await post('/api/pick', { seed: p1.seed, entries: 'alice\nbob\n\ncarol', count: 99 });
ok(r.json.count === 3 && r.json.pulse === null && r.json.winners.length === 3, 'pick by seed, text entries, count clamped');
r = await post('/api/pick', { n: 55, entries: ['a'] });
ok(r.status === 404, 'pick unknown pulse');
r = await post('/api/pick', { n: 0, entries: [] });
ok(r.status === 400, 'pick empty');
r = await get('/api/pick');
ok(r.status === 405, 'GET /api/pick → 405');

// ---- Q-Bind ----
const WKEY = randomBytes(32).toString('hex'), WALLET = addressOf(WKEY);
const kp = PQ.ml_dsa65.keygen(randomBytes(32));
const pubHex = '0x' + N.bytesToHex(kp.publicKey);
const sha3 = '0x' + N.bytesToHex(PQ.sha3_256(kp.publicKey));
const iso = (t) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
function makeBind({ block = head() - 40, hash, issued = NOW, wallet = WALLET, pqSha = sha3, key = WKEY, pqMsg } = {}) {
  const message = V.bindMessage({ wallet, pqPubSha3: pqSha, block, blockHash: hash || blockHash(block), issued: iso(issued) });
  return { message, walletSig: signPersonal(key, message), pqPub: pubHex, pqSig: '0x' + N.bytesToHex(PQ.ml_dsa65.sign(new TextEncoder().encode(pqMsg || message), kp.secretKey)) };
}
const good = makeBind();
ok(good.message.split('\n').length === 7 && !good.message.endsWith('\n') && good.message.startsWith('SPYNX Q-Bind v1\nwallet: ' + WALLET + '\nchain: 4663\npq-alg: ML-DSA-65\npq-pubkey-sha3-256: 0x'), 'bind message format', good.message);
r = await post('/api/bind', good);
const B = r.json;
ok(r.status === 201 && /^qb_[0-9a-f]{20}$/.test(B.id) && !B.existing && B.binding.wallet === WALLET && B.binding.pqPubSha3 === sha3, 'bind accepted', B);
const st = V.statement(B.bindingReceipt, SIGNER);
ok(st.valid && st.data.kind === 'q-bind' && st.data.id === B.id && st.data.messageKeccak === V.keccakHex(good.message) && st.data.wallet === WALLET, 'binding receipt signed by the engine', st);
ok(V.bind(B.binding).valid, 'stored binding re-verifies (both signatures)');
r = await post('/api/bind', { ...good, pqPublicKey: good.pqPub, pqPub: undefined });
ok(r.status === 201 && r.json.existing === true && r.json.id === B.id, 'same message again → existing (pqPublicKey alias)', r.json);
r = await get('/api/bind/' + WALLET);
ok(r.json.count === 1 && r.json.bound && r.json.bindings[0].id === B.id && r.json.bindings[0].pqSig === good.pqSig, 'lookup by wallet');
r = await get('/api/bind/' + B.id);
ok(r.json.binding.message === good.message, 'lookup by id');
r = await get('/api/bind/' + EMPTY);
ok(r.json.count === 0 && r.json.bound === false, 'wallet without bindings');
r = await get('/api/registry');
ok(r.json.total === 1 && r.json.items[0].id === B.id && r.json.items[0].pqSig === undefined, 'registry (light)');
r = await get('/api/registry?full=1');
ok(r.json.items[0].pqSig === good.pqSig, 'registry full');
const fails = [
  ['bad_message', { ...good, message: good.message + '\n' }],
  ['bad_message', { ...good, message: good.message.replace('chain: 4663', 'chain: 1') }],
  ['wallet_mismatch', { ...good, wallet: EMPTY }],
  ['bad_wallet_sig', makeBind({ key: randomBytes(32).toString('hex') })],
  ['pq_hash_mismatch', makeBind({ pqSha: '0x' + 'ab'.repeat(32) })],
  ['bad_pq_sig', makeBind({ pqMsg: 'something else' })],
  ['bad_pq_sig', { ...makeBind(), pqSig: '0x' + '00'.repeat(3309) }],
  ['old_block', makeBind({ block: head() - 4 * 1900 })],
  ['bad_block', makeBind({ hash: '0x' + '12'.repeat(32) })],
  ['bad_block', makeBind({ block: head() + 1000 })],
  ['stale_issued', makeBind({ issued: NOW - 700 })],
  ['bad_request', { message: good.message }],
];
for (const [want, body] of fails) { r = await post('/api/bind', body, { ip: '10.9.9.' + Math.floor(Math.random() * 200) }); ok(r.status >= 400 && code(r) === want, 'bind rejects: ' + want, r.json && r.json.error); }
ok(sqlite.prepare('SELECT COUNT(*) AS n FROM bindings').get().n === 1, 'no rejected binding stored');
r = await get('/api/bind');
ok(r.status === 405, 'GET /api/bind → 405');

// ---- stats ----
r = await get('/api/stats');
ok(r.json.bindings === 1 && r.json.pulses === 3 && r.json.walletsScanned >= 5 && r.json.launchesSeen === 3 && r.json.scans >= 8, 'stats', r.json);
ok(!JSON.stringify(sqlite.prepare('SELECT * FROM scanned').all()).includes(BUSY.slice(2)), 'scanned table keeps only salted hashes');

// ---- MCP ----
r = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
ok(r.json.result.serverInfo.name === 'spynx' && r.headers.get('mcp-session-id'), 'mcp initialize');
r = await post('/mcp', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
ok(r.json.result.tools.map((x) => x.name).join() === 'scan_address,token_radar,launch_feed,latest_seed,verify_binding', 'mcp tools/list');
for (const [name, args, test] of [
  ['scan_address', { address: BUSY }, (d) => d.status === 'EXPOSED' && d.publicKey.match],
  ['token_radar', { ca: TOKEN }, (d) => d.pons.creatorTaxBps === 250],
  ['launch_feed', { limit: 2, stage: 'graduated' }, (d) => d.items.length === 2],
  ['latest_seed', {}, (d) => d.pulse.n === 2],
  ['latest_seed', { n: 0 }, (d) => d.pulse.seed === p0.seed],
  ['verify_binding', { address: WALLET }, (d) => d.bound && d.bindings[0].verified.valid && d.bindings[0].verified.receiptSigner === SIGNER],
  ['verify_binding', { id: B.id }, (d) => d.verified.valid],
  ['verify_binding', { message: good.message, walletSig: good.walletSig, pqPub: good.pqPub, pqSig: good.pqSig }, (d) => d.valid],
]) {
  r = await post('/mcp', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } });
  const sc = r.json && r.json.result && r.json.result.structuredContent;
  const rc = sc && V.receipt(sc, SIGNER);
  ok(sc && !r.json.result.isError && test(sc) && rc.valid && rc.path === 'mcp:' + name && JSON.parse(r.json.result.content[0].text).receipt.signature === sc.receipt.signature, 'mcp ' + name + ' (+ signed result)', sc ? { rc, keys: Object.keys(sc) } : r.json);
}
r = await post('/mcp', { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'scan_address', arguments: { address: 'bad' } } });
ok(r.json.result.isError === true, 'mcp tool error is isError');
r = await post('/mcp', { jsonrpc: '2.0', id: 5, method: 'nope' });
ok(r.json.error.code === -32601, 'mcp unknown method');
r = await call('POST', '/mcp', { body: '{bad' });
ok(r.status === 400 && r.json.error.code === -32700, 'mcp parse error');
r = await call('GET', '/mcp');
ok(r.status === 405, 'mcp GET 405');

// ---- pages, deep links, canon host, 404, rate limit ----
r = await call('GET', '/scan/' + BUSY);
ok(r.status === 200 && r.text === 'page /app' && r.headers.get('x-robots-tag') === 'noindex', 'deep link /scan/<addr> serves /app');
r = await call('GET', '/radar/' + TOKEN);
ok(r.status === 200 && r.text === 'page /app', 'deep link /radar/<ca>');
r = await call('GET', '/');
ok(r.status === 200 && r.text === 'page /', 'page passthrough');
env.CANON_HOST = 'spynx.xyz';
r = await call('GET', '/app?x=1');
ok(r.status === 301 && r.headers.get('location') === 'https://spynx.xyz/app?x=1', 'CANON_HOST 301 for pages');
r = await call('GET', '/api/health');
ok(r.status === 200, 'APIs answer on every host');
r = await call('GET', '/app', { host: 'https://spynx.xyz' });
ok(r.status === 200 && !r.headers.get('x-robots-tag'), 'canon host serves pages without noindex');
// every *.pages.dev name (branches and deployment hashes too) and www: files as well as pages go to the domain
r = await call('GET', '/llms.txt', { host: 'https://site.spynx.pages.dev' });
ok(r.status === 301 && r.headers.get('location') === 'https://spynx.xyz/llms.txt', 'CANON_HOST 301 for static files on a branch host');
r = await call('GET', '/robots.txt', { host: 'https://www.spynx.xyz' });
ok(r.status === 301 && r.headers.get('location') === 'https://spynx.xyz/robots.txt', 'CANON_HOST 301 for www files');
r = await call('GET', '/no-such-page', { host: 'https://spynx.xyz' });
ok(r.status === 404 && r.headers.get('x-robots-tag') === 'noindex', '404 page carries x-robots-tag noindex');
delete env.CANON_HOST;
r = await call('GET', '/api/health', { host: 'https://spynx.xyz' });
ok(/max-age=31536000/.test(r.headers.get('strict-transport-security') || ''), 'HSTS on API responses');
r = await get('/api/nope');
ok(r.status === 404 && code(r) === 'not_found', 'unknown endpoint 404');
let last;
for (let i = 0; i < 21; i++) last = await call('GET', '/api/scan?address=' + EMPTY, { ip: '10.77.0.1' });
ok(last.status === 429 && code(last) === 'rate_limited' && Number(last.headers.get('retry-after')) > 0 && last.json.error.retryAfter > 0, 'rate limit 429 + retry-after', last.json);
checkReceipt(last, '429');
r = await call('OPTIONS', '/api/scan');
ok(r.status === 204 && r.headers.get('access-control-allow-origin') === '*', 'CORS preflight');

console.log(`local: ${pass} passed, ${fail} failed (${receipts} receipts verified)`);
process.exit(fail ? 1 : 0);
