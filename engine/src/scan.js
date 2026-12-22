/* SPYNX engine · Q-Scan: per-chain exposure, balances, Robinhood Chain tokens, first/sample tx, public-key recovery, Q-Grade. */

const SCAN_TTL = 60000;
const kindOf = (code) => {
  const c = String(code || '0x').toLowerCase();
  if (c === '0x' || c === '0x0') return { kind: 'eoa', delegate: null };
  if (c.startsWith('0xef0100') && c.length === 48) return { kind: 'delegated-7702', delegate: '0x' + c.slice(8) };
  return { kind: 'contract', delegate: null };
};
const isKeyed = (k) => k === 'eoa' || k === 'delegated-7702';
const txRef = (chainId, hash, block, time, extra = {}) => ({ chainId, hash: String(hash).toLowerCase(), block: block == null ? null : Number(block), time: time == null ? null : Number(time),
  url: CHAINS[chainId].explorer + '/tx/' + String(hash).toLowerCase(), ...extra });
const bsTime = (s) => { const t = Date.parse(s || ''); return Number.isFinite(t) ? Math.floor(t / 1000) : null; };

// ---------- tx discovery ----------
// Blockscout v2: newest outgoing txs (one page). first = oldest on the page when the page holds every outgoing tx.
async function bsOutgoing(cx, chainId, addr, nonce) {
  const j = await blockscout(cx, chainId, '/addresses/' + addr + '/transactions?filter=from');
  const items = ((j && j.items) || []).filter((t) => t && t.hash && t.from && String(t.from.hash || '').toLowerCase() === addr);
  if (!items.length) return { sample: null, first: null };
  const pick = (t) => txRef(chainId, t.hash, t.block_number != null ? t.block_number : t.block, bsTime(t.timestamp), { nonce: t.nonce == null ? null : Number(t.nonce) });
  const sample = pick(items[0]);
  const oldest = items[items.length - 1];
  const all = !(j && j.next_page_params) || (nonce != null && items.length >= nonce);
  const first = all && (oldest.nonce == null || Number(oldest.nonce) === 0) ? pick(oldest) : null;
  return { sample, first };
}
// Routescan (Ethereum only, Etherscan-style API): first outgoing tx in the oldest 100, else the newest outgoing
async function routescanEth(cx, addr) {
  const base = 'https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api?module=account&action=txlist&address=' + addr + '&startblock=0&endblock=999999999&page=1';
  const row = (t) => txRef(1, t.hash, t.blockNumber, t.timeStamp, { nonce: Number(t.nonce) });
  const r = await fetchJson(cx, base + '&offset=100&sort=asc', {}, 9000);
  const list = (r.json && Array.isArray(r.json.result) ? r.json.result : []).filter((t) => String(t.from || '').toLowerCase() === addr);
  if (list.length) return { first: Number(list[0].nonce) === 0 ? row(list[0]) : null, sample: row(list[0]) };
  if (budgetLeft(cx) < 3) return { first: null, sample: null };
  const r2 = await fetchJson(cx, base + '&offset=25&sort=desc', {}, 9000);
  const l2 = (r2.json && Array.isArray(r2.json.result) ? r2.json.result : []).filter((t) => String(t.from || '').toLowerCase() === addr);
  return { first: null, sample: l2.length ? row(l2[0]) : null };
}
// archive search (Robinhood Chain, Base): the smallest block where the nonce is ≥ 1 holds the address's first transaction.
// 4-way search, 3 probes per JSON-RPC batch (drpc free allows 3), archive misses retried.
async function archiveFirstTx(cx, chainId, addr, head) {
  let lo = 0, hi = head;
  const urls = CHAINS[chainId].archive;
  while (hi - lo > 1) {
    if (budgetLeft(cx) < 3) return null;
    if (cx.scanT0 && Date.now() - cx.scanT0 > SCAN_SOFT_MS) return null;
    const step = (hi - lo) / 4;
    const probes = [1, 2, 3].map((k) => lo + Math.max(1, Math.floor(step * k))).filter((b, i, a) => b > lo && b < hi && a.indexOf(b) === i);
    if (!probes.length) break;
    let res = null;
    for (let t = 0; t < 5 && !res; t++) {
      if (budgetLeft(cx) < 3) return null;
      try {
        const r = await rpcBatch(cx, chainId, probes.map((b) => ['eth_getTransactionCount', [addr, '0x' + b.toString(16)]]), { urls, ms: 8000 });
        if (r.every((x) => x !== undefined)) res = r;
      } catch (e) { if (e.budget) return null; }
    }
    if (!res) return null;
    let nlo = lo, nhi = hi;
    for (let i = 0; i < probes.length; i++) { if (num(res[i]) >= 1) { nhi = probes[i]; break; } nlo = probes[i]; }
    lo = nlo; hi = nhi;
  }
  const b = await rpc(cx, chainId, 'eth_getBlockByNumber', ['0x' + hi.toString(16), true], { tries: 2 });
  const txs = (b && b.transactions) || [];
  const tx = txs.find((t) => String(t.from).toLowerCase() === addr && num(t.nonce) === 0) || txs.find((t) => String(t.from).toLowerCase() === addr);
  return tx ? { ref: txRef(chainId, tx.hash, hi, num(b.timestamp), { nonce: num(tx.nonce) }), tx } : null;
}

// ---------- public key from one signed tx ----------
async function recoverTx(cx, chainId, hash, txObj) {
  const tx = txObj || await rpc(cx, chainId, 'eth_getTransactionByHash', [hash], { tries: 1 });
  if (!tx) throw new E(404, 'not_found', 'That transaction was not found on ' + CHAINS[chainId].name + '.');
  const r = SpynxRecover.fromRpcTx(tx);
  const pr = SpynxRecover.proof(r.publicKey, r.address);
  return {
    publicKey: r.publicKey, publicKeyCompressed: r.publicKeyCompressed, x: '0x' + r.publicKey.slice(4, 68), y: '0x' + r.publicKey.slice(68),
    pubkeyKeccak: r.pubkeyKeccak, derivedAddress: pr.derived, from: r.from, match: r.match,
    proof: 'keccak256(publicKey[1:])[12:] == address',
    tx: { chainId, hash: String(tx.hash).toLowerCase(), block: tx.blockNumber ? num(tx.blockNumber) : null, type: r.type, signingHash: r.signingHash, recoveryBit: r.recoveryBit,
      txHashComputed: r.txHashComputed, txHashMatch: r.txHashMatch, url: CHAINS[chainId].explorer + '/tx/' + String(tx.hash).toLowerCase() },
    recoveredBy: 'engine (kit/recover.js)',
  };
}

// ---------- Robinhood Chain token balances ----------
async function tokenMeta(cx, cas, holder) {
  // balanceOf(holder) + decimals() + symbol() per token, all in Multicall3 aggregates (one RPC request per 100 calls);
  // a token whose reads failed (endpoint trouble) is listed in `unread`, never silently dropped
  const bd = '0x70a08231' + holder.slice(2).padStart(64, '0');
  const r = await multicall(cx, ROBINHOOD, cas.flatMap((a) => [[a, bd], [a, '0x313ce567'], [a, '0x95d89b41']]));
  const bad = new Set(r.failed), items = [], unread = [];
  cas.forEach((a, i) => {
    if (bad.has(3 * i) || bad.has(3 * i + 1)) { unread.push(a); return; }
    const raw = r.out[3 * i];
    if (raw === undefined || big(raw) === 0n) return;   // reverted (not a token) or nothing held
    items.push({ address: a, raw, decimals: r.out[3 * i + 1], symbol: r.out[3 * i + 2] });
  });
  return { items, unread, errors: r.errors };
}
async function rhTokens(cx, addr, notes, given, errs = []) {
  let items = [], source = null, complete = false, unread = [];
  if (given && given.length) {
    const meta = await tokenMeta(cx, given, addr);
    for (const m of meta.items) {
      const v = big(m.raw);
      const dec = m.decimals && m.decimals !== '0x' ? num(m.decimals) : 18;
      items.push({ address: m.address, symbol: abiString(m.symbol), name: null, decimals: dec, raw: v.toString(), balance: units(v, dec), priceUsd: null, priceSource: null });
    }
    source = 'caller-list, balances read on-chain'; complete = !meta.unread.length;
    if (meta.unread.length) { unread = meta.unread; errs.push('Robinhood tokens: ' + meta.unread.length + ' of ' + given.length + ' balances could not be read (' + meta.errors.join('; ').slice(0, 120) + '); listed in tokens.unread.'); }
  } else try {
    const j = await blockscout(cx, ROBINHOOD, '/addresses/' + addr + '/token-balances');
    for (const x of Array.isArray(j) ? j : []) {
      const t = x.token || {};
      if (t.type && t.type !== 'ERC-20') continue;
      const a = lowAddr(t.address_hash || t.address || '');
      if (!a || !x.value || x.value === '0') continue;
      const dec = Number(t.decimals || 18);
      items.push({ address: a, symbol: t.symbol || null, name: t.name || null, decimals: dec, raw: String(x.value), balance: units(BigInt(x.value), dec),
        priceUsd: fnum(t.exchange_rate), priceSource: t.exchange_rate ? 'blockscout' : null });
    }
    source = 'blockscout'; complete = true;
  } catch (e) {
    if (e.budget) throw e;
    notes.push('Robinhood Chain token list: Blockscout not reachable from the engine (' + String(e.message).slice(0, 60) + '); checked the 40 largest Pons tokens by RPC instead.');
    const L = await ponsList(cx, { sort: 'mcap' }).catch((e) => { errs.push('Robinhood tokens: the Pons token list could not be read (' + String(e.message || e).slice(0, 60) + '); tokens not checked.'); return null; });
    const toks = (L ? L.items : []).map((x) => ({ a: lowAddr(x.address), sym: x.symbol, name: x.name, dec: Number(x.decimals || 18), price: fnum(x.priceUsd) })).filter((x) => x.a);
    if (toks.length) {
      const data = '0x70a08231' + addr.slice(2).padStart(64, '0');
      const bal = await multicall(cx, ROBINHOOD, toks.map((t) => [t.a, data]), { ms: 6000 });
      const res = bal.out;
      if (bal.failed.length) { unread = bal.failed.map((i) => toks[i].a); errs.push('Robinhood tokens: ' + bal.failed.length + ' of ' + toks.length + ' Pons-token balances could not be read (' + bal.errors.join('; ').slice(0, 120) + '); listed in tokens.unread.'); }
      toks.forEach((t, i) => {
        const v = big(res[i]);
        if (v > 0n) items.push({ address: t.a, symbol: t.sym, name: t.name, decimals: t.dec, raw: v.toString(), balance: units(v, t.dec), priceUsd: t.price, priceSource: t.price ? 'pons' : null });
      });
      source = 'rpc:pons-top40';
    }
  }
  // prices: Pons (cached list) then DexScreener for the rest (pairs with ≥ $1,000 liquidity only)
  const pons = stale('pons|list|mcap') || stale('pons|list|newest');
  if (pons) for (const it of items) if (it.priceUsd == null) { const p = pons.items.find((x) => lowAddr(x.address) === it.address); if (p && fnum(p.priceUsd)) { it.priceUsd = fnum(p.priceUsd); it.priceSource = 'pons'; } }
  const need = items.filter((x) => x.priceUsd == null).map((x) => x.address).slice(0, 30);
  if (need.length && budgetLeft(cx) > 6) {
    const d = await dexTokens(cx, need, { pairs: 0 }).catch((e) => { errs.push('Token prices: DexScreener could not be read (' + String(e.message || e).slice(0, 60) + '); ' + need.length + ' token(s) have no USD value.'); return {}; });
    for (const it of items) { const p = d[it.address]; if (it.priceUsd == null && p && p.priceUsd && (p.mainPool ? p.mainPool.liquidityUsd : p.liquidityUsd) >= 1000) { it.priceUsd = p.priceUsd; it.priceSource = p.priceSrc || 'dexscreener'; } }
  }
  for (const it of items) it.valueUsd = it.priceUsd != null ? round(Number(it.balance) * it.priceUsd, 2) : null;
  items.sort((a, b) => (b.valueUsd || 0) - (a.valueUsd || 0));
  return { chainId: ROBINHOOD, source, complete: complete && !unread.length, items: items.slice(0, 100), count: items.length, unread };
}

// ---------- Q-Grade ----------
const GRADES = [[90, 'A'], [75, 'B'], [60, 'C'], [45, 'D'], [30, 'E'], [0, 'F']];
const gradeOf = (score) => GRADES.find(([min]) => score >= min)[1];
const usdText = (v) => '$' + (v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(2));
function qgrade(s) {
  const reasons = [];
  let score;
  if (s.status === 'CONTRACT') {
    score = 80;
    reasons.push('This is a smart contract: it has no private key of its own, so there is no public key to recover.');
    reasons.push('Its quantum risk is the risk of the keys that control it (owners, multisig signers, upgrade admins). Scan those addresses too.');
  } else if (s.status === 'EXPOSED') {
    score = 55;
    const c = s.chains.filter((x) => x.exposed).map((x) => x.name + ' (' + x.nonce + ' tx' + (x.nonce === 1 ? '' : 's') + ')');
    const list = c.length > 1 ? c.slice(0, -1).join(', ') + ' and ' + c[c.length - 1] : c[0];
    reasons.push('It has sent transactions on ' + list + '. Every signed transaction publishes the public key.');
    const v = s.valueAtRiskUsd || 0;
    if (v >= 100000) score -= 30; else if (v >= 10000) score -= 22; else if (v >= 1000) score -= 14; else if (v >= 100) score -= 7; else if (v >= 1) score -= 2;
    reasons.push(v >= 1 ? usdText(v) + ' sits behind this exposed key across the chains checked (one key controls the address on every EVM chain).' : 'It holds almost nothing on the chains checked, so little is at risk today.');
    if (s.chains.some((x) => x.kind === 'delegated-7702')) { score -= 5; reasons.push('It is an EIP-7702 delegated account: contract code runs for it, but the same private key still controls it.'); }
    reasons.push('A large fault-tolerant quantum computer running Shor\'s algorithm could derive the private key from that public key. Nobody knows when one will exist.');
  } else {
    score = 100;
    reasons.push('No transaction from this address on the ' + s.chains.length + ' chains checked, so its public key is not on-chain there yet.');
    if ((s.valueUsd || 0) >= 1) reasons.push('It holds ' + usdText(s.valueUsd) + '. Its first outgoing transaction will publish the public key.');
    else reasons.push('It holds nothing on the chains checked.');
    reasons.push('Off-chain signatures (logins, permits) can also reveal a public key; this scan only sees on-chain transactions.');
  }
  if (s.partial) { reasons.push('Some data could not be read (' + s.errors.length + ' source' + (s.errors.length === 1 ? '' : 's') + ' failed); the grade uses what was read.'); }
  score = Math.max(0, Math.min(100, score));
  return { grade: gradeOf(score), score, reasons };
}

// ---------- first-tx cache (D1) ----------
const ftKey = async (cx, chainId, addr) => (await sha256hex((cx.env.SALT || 'spynx') + '|ft|' + chainId + '|' + addr)).slice(0, 40);
async function firstTxGet(cx, addr, chainIds) {
  if (!cx.env.DB || !chainIds.length) return {};
  const keys = await Promise.all(chainIds.map((id) => ftKey(cx, id, addr)));
  const rows = await cx.env.DB.prepare('SELECT h, chain, hash, block, time FROM firsttx WHERE h IN (' + keys.map(() => '?').join(',') + ')').bind(...keys).all();
  const out = {};
  for (const r of rows.results || []) out[r.chain] = txRef(r.chain, r.hash, r.block, r.time, { nonce: 0 });
  return out;
}
async function firstTxPut(cx, addr, chains) {
  if (!cx.env.DB) return;
  const t = nowS();
  const st = await Promise.all(chains.filter((c) => c.firstTx && c.firstTx.nonce === 0).map(async (c) => cx.env.DB.prepare('INSERT OR IGNORE INTO firsttx (h, chain, hash, block, time, t) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(await ftKey(cx, c.chainId, addr), c.chainId, c.firstTx.hash, c.firstTx.block, c.firstTx.time, t)));
  if (st.length) await cx.env.DB.batch(st);
}

// ---------- the scan ----------
async function scanAddress(cx, address, opt = {}) {
  const addr = checkAddress(address);
  const key = 'scan|' + addr + (opt.tx ? '|' + opt.txChain + ':' + opt.tx : '') + (opt.tokens && opt.tokens.length ? '|t:' + opt.tokens.join(',') : '');
  let out;
  try { out = await cached(key, SCAN_TTL, () => scanFresh(cx, addr, opt)); }
  catch (e) {
    if (e instanceof E) throw e;
    // an upstream failure the scan did not absorb: say so (502, retryable) instead of a bare 500, and log the cause
    console.log('scan_error', addr.slice(0, 10), String((e && e.stack) || e).slice(0, 400));
    throw new E(502, 'upstream', 'A data source did not answer during the scan. Try again in a few seconds.', { retryable: true });
  }
  cx.ctx && cx.ctx.waitUntil && cx.ctx.waitUntil(noteScan(cx.env, addr, out.grade).catch(() => {}));
  return out;
}
async function noteScan(env, addr, grade) {
  if (!env.DB) return;
  const h = (await sha256hex((env.SALT || 'spynx') + '|' + addr)).slice(0, 32), t = nowS();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO scanned (h, first, last, n) VALUES (?, ?, ?, 1) ON CONFLICT(h) DO UPDATE SET last = excluded.last, n = n + 1').bind(h, t, t),
    env.DB.prepare("INSERT INTO counters (k, n, t) VALUES ('scans', 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1, t = excluded.t").bind(t),
  ]);
}
const SCAN_SOFT_MS = 11000;   // after this, slow optional lookups (archive search) stop and the scan answers with what it has
async function scanFresh(cx, addr, opt) {
  const errors = [], notes = [], t0 = Date.now(), timing = {};
  cx.scanT0 = t0;
  const lap = (k, since) => { timing[k] = Date.now() - since; };
  const [price, ...per] = await Promise.all([
    ethUsd(cx).finally(() => lap('ethUsd', t0)),
    ...CHAIN_ORDER.map((id) => rpcBatch(cx, id, [['eth_getTransactionCount', [addr, 'latest']], ['eth_getBalance', [addr, 'latest']], ['eth_getCode', [addr, 'latest']]], { ms: 6000 })
      .then((r) => ({ id, r })).catch((e) => ({ id, err: String(e.message || e) })).finally(() => lap('rpc' + id, t0))),
  ]);
  const eth = price ? price.usd : null;
  const chains = per.map(({ id, r, err }) => {
    const c = CHAINS[id];
    const base = { chainId: id, name: c.name, explorer: c.explorer + '/address/' + addr };
    if (err || !r || r[0] === undefined || r[1] === undefined || r[2] === undefined) {
      errors.push(c.name + ' RPC: ' + (err || 'incomplete answer'));
      return { ...base, ok: false, nonce: null, balance: null, balanceWei: null, balanceUsd: null, kind: null, delegate: null, exposed: null, firstTx: null, sampleTx: null, txLookup: 'unavailable' };
    }
    const nonce = num(r[0]), wei = big(r[1]), k = kindOf(r[2]);
    return { ...base, ok: true, nonce, balance: units(wei), balanceWei: wei.toString(), balanceUsd: eth != null ? round(unitsNum(wei) * eth, 2) : null,
      kind: k.kind, delegate: k.delegate, exposed: isKeyed(k.kind) && nonce > 0, firstTx: null, sampleTx: null, txLookup: null };
  });

  // tokens on Robinhood Chain (only for keyed accounts or contracts alike: balances are balances)
  const tT = Date.now();
  const tokensP = rhTokens(cx, addr, notes, opt.tokens, errors).finally(() => lap('tokens', tT)).catch((e) => { errors.push('Robinhood tokens: ' + String(e.message || e).slice(0, 80)); return { chainId: ROBINHOOD, source: null, complete: false, items: [], count: 0, unread: opt.tokens || [] }; });

  // tx discovery on exposed chains (Blockscout first; Ethereum also Routescan; Robinhood also the archive search)
  const exposed = chains.filter((c) => c.exposed);
  const rawTx = {};   // chainId → full tx object when we already have it
  await Promise.all(exposed.map(async (c) => {
    try { const r = await bsOutgoing(cx, c.chainId, addr, c.nonce); c.sampleTx = r.sample; c.firstTx = r.first; c.txLookup = 'blockscout'; }
    catch (e) { if (e.budget) return; c.txLookup = e.blocked ? 'blockscout-blocked' : 'blockscout-error'; }
  }));
  // first txs found earlier are kept in D1 (keyed by a salted hash of chain + address; a first tx never changes)
  const tX = Date.now();
  const known = await firstTxGet(cx, addr, exposed.map((c) => c.chainId)).catch(() => ({}));
  for (const c of exposed) if (!c.firstTx && known[c.chainId]) { c.firstTx = known[c.chainId]; c.sampleTx = c.sampleTx || known[c.chainId]; c.txLookup = (c.txLookup === 'blockscout' ? 'blockscout+' : '') + 'cache'; }
  // Ethereum (Routescan) and Robinhood Chain (archive search) in parallel; Base archive search only when nothing else gave a tx
  const found = [];
  const lookup = async (c) => {
    if (c.firstTx) return;
    if (budgetLeft(cx) < 4) { notes.push(c.name + ' tx lookup skipped: engine subrequest budget used up; the site can look the tx up in the browser.'); return; }
    try {
      if (c.chainId === 1) {
        const r = await routescanEth(cx, addr);
        if (r.first || r.sample) { c.firstTx = c.firstTx || r.first; c.sampleTx = c.sampleTx || r.sample; c.txLookup = c.txLookup === 'blockscout' ? 'blockscout+routescan' : 'routescan'; if (r.first) found.push(c); }
      } else if (CHAINS[c.chainId].archive && budgetLeft(cx) >= 12) {
        const head = c.chainId === ROBINHOOD ? await latestBlock(cx).then((b) => b.number).catch(() => null) : num(await rpc(cx, c.chainId, 'eth_blockNumber', []).catch(() => null));
        if (head) {
          const r = await archiveFirstTx(cx, c.chainId, addr, head);
          if (r) { c.firstTx = r.ref; c.sampleTx = c.sampleTx || r.ref; rawTx[c.chainId + ':' + r.ref.hash] = r.tx; c.txLookup = c.txLookup === 'blockscout' ? 'blockscout+archive' : 'rpc-archive-search'; found.push(c); }
        }
      }
    } catch (e) { if (!e.budget) errors.push(c.name + ' tx lookup: ' + String(e.message || e).slice(0, 80)); }
  };
  await Promise.all(exposed.filter((c) => c.chainId === 1 || c.chainId === ROBINHOOD).map(lookup));
  if (!exposed.some((c) => c.sampleTx)) { const b = exposed.find((c) => c.chainId === 8453); if (b) await lookup(b); }
  lap('txLookup', tX);
  if (found.length) cx.ctx && cx.ctx.waitUntil && cx.ctx.waitUntil(firstTxPut(cx, addr, found).catch(() => {}));
  for (const c of exposed) if (!c.sampleTx) c.txLookup = c.txLookup === 'blockscout' ? 'blockscout-empty' : 'browser';

  // public key: a tx the caller named, else Robinhood → Ethereum → Base → Arbitrum
  let publicKey = null;
  const cands = [];
  if (opt.tx) cands.push({ chainId: opt.txChain, hash: opt.tx, given: true });
  for (const id of [ROBINHOOD, 1, 8453, 42161]) { const c = chains.find((x) => x.chainId === id); if (c && c.sampleTx) cands.push({ chainId: id, hash: c.sampleTx.hash }); }
  for (const cd of cands) {
    if (budgetLeft(cx) < 2 && !rawTx[cd.chainId + ':' + cd.hash]) break;
    try {
      const pk = await recoverTx(cx, cd.chainId, cd.hash, rawTx[cd.chainId + ':' + cd.hash]);
      if (pk.from === addr && pk.match) { publicKey = pk; break; }
      if (cd.given) notes.push('The transaction you named was not sent by this address (it was sent by ' + pk.from + ').');
    } catch (e) { if (e.budget) break; notes.push('Public-key recovery from ' + cd.hash.slice(0, 12) + '… failed: ' + String(e.message || e).slice(0, 80)); }
  }

  const tokens = await tokensP;
  const okChains = chains.filter((c) => c.ok);
  const nativeUsd = okChains.reduce((s, c) => s + (c.balanceUsd || 0), 0);
  const tokenUsd = tokens.items.reduce((s, t) => s + (t.valueUsd || 0), 0);
  const valueUsd = round(nativeUsd + tokenUsd, 2);
  const anyExposed = okChains.some((c) => c.exposed);
  const anyContract = okChains.some((c) => c.kind === 'contract');
  const status = anyExposed ? 'EXPOSED' : anyContract ? 'CONTRACT' : 'SEALED';
  const kinds = [...new Set(okChains.map((c) => c.kind))];
  const s = {
    address: addr, checksum: SpynxRecover.checksum(addr), status, exposed: anyExposed, exposedOn: okChains.filter((c) => c.exposed).map((c) => c.chainId),
    kind: kinds.length === 1 ? kinds[0] : kinds.length ? 'mixed' : null,
    valueUsd, valueAtRiskUsd: status === 'EXPOSED' ? valueUsd : status === 'CONTRACT' ? null : 0,
    ethUsd: eth, ethUsdSource: price ? price.source : null,
    chains, tokens, publicKey,
    firstTx: chains.map((c) => c.firstTx).filter(Boolean).sort((a, b) => (a.time || 9e12) - (b.time || 9e12))[0] || null,
    partial: errors.length > 0, errors, notes,
  };
  const g = qgrade(s);
  // field order: the headline first
  return { address: s.address, checksum: s.checksum, status, grade: g.grade, score: g.score, reasons: g.reasons, exposed: s.exposed, exposedOn: s.exposedOn, kind: s.kind,
    valueUsd: s.valueUsd, valueAtRiskUsd: s.valueAtRiskUsd, firstTx: s.firstTx, publicKey, chains, tokens, ethUsd: s.ethUsd, ethUsdSource: s.ethUsdSource,
    partial: s.partial, errors, notes, subrequests: cx.sub, ms: Date.now() - t0, timing, ts: nowS() };
}

// GET /api/recover?chain=&tx= : recover the public key of any signed tx (by hash), server side
async function apiRecover(cx, url) {
  const chainId = Number(url.searchParams.get('chain') || ROBINHOOD);
  chainOf(chainId);
  const tx = String(url.searchParams.get('tx') || '').trim().toLowerCase();
  if (!HASH.test(tx)) throw new E(400, 'bad_request', 'tx must be a transaction hash (0x + 64 hex).');
  return cached('recover|' + chainId + '|' + tx, 300000, () => recoverTx(cx, chainId, tx).then((r) => ({ chainId, ...r, ts: nowS() })))
    .catch((e) => { if (e instanceof E) throw e; throw new E(422, 'cannot_recover', 'Could not recover a key from that transaction: ' + String(e.message || e).slice(0, 120)); });
}

// GET /api/exposure?addresses=a,b,… (≤ 60): Robinhood Chain nonce + code → exposed or not (used for token holders found in the browser)
async function exposureOf(cx, addrs) {
  const out = {};
  const todo = addrs.filter((a) => { const h = memo.get('exp|' + a); if (h && Date.now() < h.exp) { out[a] = h.v; return false; } return true; });
  let failed = 0, errors = [];
  if (todo.length) {
    // nonces: one call per address (chunked + retried, rpcMany); code: all addresses in one eth_call (codeOf), getCode as fallback
    const [nonces, codes] = await Promise.all([
      rpcMany(cx, ROBINHOOD, todo.map((a) => ['eth_getTransactionCount', [a, 'latest']]), { ms: 9000 }),
      codeOf(cx, ROBINHOOD, todo).then((out) => ({ out, failed: [], errors: [] }))
        .catch(() => rpcMany(cx, ROBINHOOD, todo.map((a) => ['eth_getCode', [a, 'latest']]), { ms: 9000 })),
    ]);
    errors = [...new Set([...nonces.errors, ...codes.errors])].slice(0, 3);
    todo.forEach((a, j) => {
      const n = nonces.out[j], code = codes.out[j];
      if (n === undefined || code === undefined) { failed++; out[a] = { address: a, kind: null, nonce: null, exposed: null, error: true }; return; }
      const k = kindOf(code), v = { address: a, kind: k.kind, nonce: num(n), exposed: isKeyed(k.kind) && num(n) > 0 };
      out[a] = v; memo.set('exp|' + a, { v, exp: Date.now() + 120000 });
    });
  }
  const items = addrs.map((a) => out[a]);
  items.failed = failed; items.errors = errors;
  return items;
}
async function apiExposure(cx, url) {
  const raw = String(url.searchParams.get('addresses') || '').split(/[\s,]+/).filter(Boolean);
  if (!raw.length) throw new E(400, 'bad_request', 'addresses is required: up to 60 addresses separated by commas.');
  if (raw.length > 60) throw new E(400, 'bad_request', 'At most 60 addresses per call.');
  const addrs = [...new Set(raw.map((a) => checkAddress(a)))];
  const items = await exposureOf(cx, addrs);
  const errors = items.failed ? [items.failed + ' of ' + addrs.length + ' addresses could not be read (' + items.errors.join('; ').slice(0, 120) + ').'] : [];
  return { chainId: ROBINHOOD, items: [...items], exposed: items.filter((x) => x.exposed).length, unread: items.filter((x) => x.error).map((x) => x.address), partial: errors.length > 0, errors, ts: nowS() };
}
