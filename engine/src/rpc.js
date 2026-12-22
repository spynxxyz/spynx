/* SPYNX engine · chains: JSON-RPC with fallbacks (budgeted), Blockscout v2, ETH/USD. */

const CHAINS = {
  4663: { id: 4663, key: 'robinhood', name: 'Robinhood Chain',
    rpcs: ['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://robinhood.daybreak-rpc.network', 'https://rpc.mainnet.chain.robinhood.com'],
    archive: ['https://robinhood.drpc.org'], blockscout: 'https://robinhoodchain.blockscout.com', explorer: 'https://robinhoodchain.blockscout.com' },
  1: { id: 1, key: 'ethereum', name: 'Ethereum',
    rpcs: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'], blockscout: 'https://eth.blockscout.com', explorer: 'https://etherscan.io' },
  42161: { id: 42161, key: 'arbitrum', name: 'Arbitrum One',
    rpcs: ['https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org', 'https://arb1.arbitrum.io/rpc'], blockscout: 'https://arbitrum.blockscout.com', explorer: 'https://arbiscan.io' },
  8453: { id: 8453, key: 'base', name: 'Base',
    rpcs: ['https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://mainnet.base.org'], archive: ['https://base.drpc.org'], blockscout: 'https://base.blockscout.com', explorer: 'https://basescan.org' },
};
const CHAIN_ORDER = [4663, 1, 42161, 8453];
const chainOf = (id) => { const c = CHAINS[Number(id)]; if (!c) throw new E(400, 'bad_chain', 'chain must be one of ' + CHAIN_ORDER.join(', ') + '.'); return c; };
const big = (h) => { try { return h && h !== '0x' ? BigInt(h) : 0n; } catch (e) { return 0n; } };
const num = (h) => Number(big(h));
// largest JSON-RPC batch each public endpoint accepts (tested 22 Dec 2026)
const maxBatch = (u) => (u.includes('drpc.org') ? 3 : u.includes('daybreak-rpc') ? 20 : u.includes('publicnode.com') ? 100 : 50);
// wei (BigInt) → decimal string with up to 18 decimals, trimmed
function units(v, dec = 18) {
  v = BigInt(v); const neg = v < 0n; if (neg) v = -v;
  const D = 10n ** BigInt(dec), w = v / D, f = (v % D).toString().padStart(dec, '0').replace(/0+$/, '');
  return (neg ? '-' : '') + w.toString() + (f ? '.' + f : '');
}
const unitsNum = (v, dec = 18) => Number(units(v, dec));

const RETRYABLE = /historical state|missing trie node|header not found|timeout|rate|limit|busy|temporarily|503|502|429/i;
const HEDGE_MS = 900;   // a slow endpoint gets company: after this long the next endpoint is asked too, first good answer wins
// try endpoints in order; a failure moves on at once, a slow one starts the next in parallel after hedgeMs
function hedged(list, attempt, hedgeMs = HEDGE_MS) {
  return new Promise((resolve, reject) => {
    let i = 0, pending = 0, done = false, lastErr = new Error('no endpoint');
    const finish = (fn, v) => { if (!done) { done = true; fn(v); } };
    const launch = () => {
      if (done || i >= list.length) return;
      const u = list[i++]; pending++;
      const timer = hedgeMs > 0 ? setTimeout(launch, hedgeMs) : null;
      attempt(u).then((v) => { if (timer) clearTimeout(timer); finish(resolve, v); }).catch((e) => {
        if (timer) clearTimeout(timer);
        pending--; lastErr = e;
        if (e && (e.budget || e.rpc)) return finish(reject, e);
        if (i < list.length) launch(); else if (pending === 0) finish(reject, lastErr);
      });
    };
    launch();
  });
}
// one JSON-RPC call over the chain's endpoints (or `urls`); `tries` repeats an endpoint on archive misses (drpc)
async function rpc(cx, chainId, method, params, { urls, tries = 1, ms = 9000, hedge = HEDGE_MS } = {}) {
  const list = urls || chainOf(chainId).rpcs;
  try {
    return await hedged(list, async (u) => {
      let last = 'no answer';
      for (let t = 0; t < tries; t++) {
        const r = await fetchJson(cx, u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, ms);
        const j = r.json;
        if (j && 'result' in j) return j.result;
        last = (j && j.error && j.error.message) || 'http ' + r.status;
        if (j && j.error && !RETRYABLE.test(last)) { const e = new Error(last); e.rpc = true; throw e; }
      }
      throw new Error(last);
    }, hedge);
  } catch (e) {
    if (e.budget || e.rpc) throw e;
    throw new Error('rpc ' + method + ' failed: ' + String(e.message || e).slice(0, 160));
  }
}
// a JSON-RPC batch on one endpoint (endpoints whose batch limit is too small are skipped); results in call order,
// undefined where an item failed; the per-item error messages ride along as out.errs (null where the item answered)
async function rpcBatch(cx, chainId, calls, { ms = 10000, urls, hedge = HEDGE_MS } = {}) {
  const list = (urls || chainOf(chainId).rpcs).filter((u) => calls.length <= maxBatch(u));
  try {
    return await hedged(list, async (u) => {
      const r = await fetchJson(cx, u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(calls.map((c, i) => ({ jsonrpc: '2.0', id: i, method: c[0], params: c[1] }))) }, ms);
      if (!Array.isArray(r.json)) throw new Error((r.json && r.json.error && r.json.error.message) || 'http ' + r.status);
      const out = new Array(calls.length).fill(undefined), errs = new Array(calls.length).fill('no answer');
      for (const x of r.json) if (x && x.id != null && x.id >= 0 && x.id < calls.length) {
        if ('result' in x) { out[x.id] = x.result; errs[x.id] = null; } else if (x.error) errs[x.id] = String(x.error.message || 'error');
      }
      const failed = errs.filter(Boolean);
      // nothing answered and the endpoint says "busy/rate/limit": let the next endpoint try the whole batch
      if (!out.some((x) => x !== undefined) && failed.some((m) => RETRYABLE.test(m))) throw new Error(failed.find((m) => RETRYABLE.test(m)));
      out.errs = errs;
      return out;
    }, hedge);
  } catch (e) {
    if (e.budget) throw e;
    throw new Error('rpc batch failed: ' + String(e.message || e).slice(0, 160));
  }
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const REVERTED = /revert|execution|invalid opcode/i;   // a real answer from the chain, not an endpoint failure
// many calls, robustly (22 Dec: one 50–54-call batch got rate-limited on the only endpoint that accepted it):
// chunks of ≤ `chunk` calls, ≤ `conc` chunks in flight, each chunk starts at a different endpoint and is retried with
// backoff; items that failed with a retryable error get one more pass. Never throws for endpoint trouble: returns
// { out, failed, errors } — out[i] undefined where call i could not be read (index in `failed`), or where it reverted.
async function rpcMany(cx, chainId, calls, { chunk = 20, conc = 3, ms = 8000, tries = 3 } = {}) {
  const all = chainOf(chainId).rpcs;
  const out = new Array(calls.length).fill(undefined), why = new Array(calls.length).fill('not sent');
  let rot = 0;
  const pass = async (idx, tryCount) => {
    const nChunks = Math.ceil(idx.length / chunk), size = Math.ceil(idx.length / Math.max(1, nChunks));
    const parts = [];
    for (let i = 0; i < idx.length; i += size) parts.push(idx.slice(i, i + size));
    let next = 0;
    const worker = async () => {
      while (next < parts.length) {
        const part = parts[next++], k = rot++;
        const list = all.filter((u) => part.length <= maxBatch(u));
        if (!list.length) { part.forEach((i) => { why[i] = 'batch too large for every endpoint'; }); continue; }
        for (let t = 0; t < tryCount; t++) {
          if (t) await sleep(250 * 2 ** (t - 1) + Math.floor(Math.random() * 150));
          if (budgetLeft(cx) < 1) { part.forEach((i) => { if (out[i] === undefined) why[i] = 'engine subrequest budget used up'; }); break; }
          const r0 = (k + t) % list.length, order = list.slice(r0).concat(list.slice(0, r0));
          try {
            const res = await rpcBatch(cx, chainId, part.map((i) => calls[i]), { ms, urls: order });
            part.forEach((i, j) => { if (res[j] !== undefined) { out[i] = res[j]; why[i] = null; } else why[i] = (res.errs && res.errs[j]) || 'no answer'; });
            break;
          } catch (e) {
            const m = e.budget ? 'engine subrequest budget used up' : String(e.message || e).replace(/^rpc batch failed: /, '');
            part.forEach((i) => { why[i] = m; });
            if (e.budget) break;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(conc, parts.length) }, worker));
  };
  await pass(calls.map((_, i) => i), tries);
  // second pass for items that failed for endpoint reasons (rate limits, timeouts), not for reverts
  const again = calls.map((_, i) => i).filter((i) => out[i] === undefined && why[i] && !REVERTED.test(why[i]) && !/budget/.test(why[i]));
  if (again.length && budgetLeft(cx) > 1) { await sleep(400); await pass(again, 2); }
  const failed = calls.map((_, i) => i).filter((i) => out[i] === undefined && why[i] && !REVERTED.test(why[i]));
  const errors = [...new Set(failed.map((i) => String(why[i]).slice(0, 100)))].slice(0, 3);
  return { out, failed, errors };
}

// one JSON-RPC call, retried with backoff when every endpoint failed for endpoint reasons (rate limits, timeouts)
async function rpcRetry(cx, chainId, method, params, opt = {}, tries = 3) {
  let last;
  for (let t = 0; t < tries; t++) {
    if (t) await sleep(300 * 2 ** (t - 1) + Math.floor(Math.random() * 200));
    try { return await rpc(cx, chainId, method, params, opt); }
    catch (e) { last = e; if (e.budget || e.rpc || budgetLeft(cx) < 2) break; }
  }
  throw last;
}

// ---------------- Multicall3 (22 Dec: public RPCs count every batch item against their rate limit, so many eth_calls go
// into ONE eth_call to Multicall3.aggregate3; deployed on Robinhood Chain at the canonical address, checked 22 Dec 2026) ----------------
const MULTICALL3 = '0xca11bde05977b3631167028862be2a173976ca11';
const w256 = (n) => BigInt(n).toString(16).padStart(64, '0');
function mcEncode(calls) {   // aggregate3((address target, bool allowFailure, bytes callData)[])
  const parts = calls.map(([to, data]) => { const d = String(data).slice(2); return w256(BigInt(to)) + w256(1) + w256(96) + w256(d.length / 2) + d.padEnd(Math.ceil(d.length / 64) * 64, '0'); });
  let off = 32 * calls.length, heads = '';
  for (const x of parts) { heads += w256(off); off += x.length / 2; }
  return '0x82ad56cb' + w256(32) + w256(calls.length) + heads + parts.join('');
}
function mcDecode(hex) {   // (bool success, bytes returnData)[]
  const h = String(hex).slice(2), word = (i) => BigInt('0x' + (h.slice(i * 2, i * 2 + 64) || '0'));
  const arr = Number(word(0)), n = Number(word(arr)), base = arr + 32, out = [];
  for (let k = 0; k < n; k++) {
    const e = base + Number(word(base + 32 * k)), bo = e + Number(word(e + 32)), len = Number(word(bo));
    out.push({ ok: word(e) === 1n, data: '0x' + h.slice((bo + 32) * 2, (bo + 32 + len) * 2) });
  }
  return out;
}
// many eth_calls [[to, data]] → { out: [hex | undefined], failed: [i], errors } (undefined + not in failed = the call reverted);
// ≤ 100 calls per aggregate3, each one RPC request with hedging + retries, plain batches as fallback; never throws for endpoint trouble
async function multicall(cx, chainId, calls, { per = 100, ms = 9000 } = {}) {
  const out = new Array(calls.length).fill(undefined), failed = [], errors = [];
  const parts = [];
  for (let i = 0; i < calls.length; i += per) parts.push(i);
  await Promise.all(parts.map(async (i) => {
    const part = calls.slice(i, i + per);
    try {
      const res = mcDecode(await rpcRetry(cx, chainId, 'eth_call', [{ to: MULTICALL3, data: mcEncode(part) }, 'latest'], { ms }));
      if (res.length !== part.length) throw new Error('multicall answered ' + res.length + ' of ' + part.length);
      res.forEach((r, j) => { if (r.ok) out[i + j] = r.data; });
    } catch (e) {
      // the aggregate failed on every endpoint: fall back to plain batches (chunked + retried), so a partial answer is still possible
      const fb = e.budget ? null : await rpcMany(cx, chainId, part.map(([to, data]) => ['eth_call', [{ to, data }, 'latest']]), { ms });
      if (!fb) { part.forEach((_, j) => failed.push(i + j)); errors.push('engine subrequest budget used up'); return; }
      part.forEach((_, j) => { if (fb.out[j] !== undefined) out[i + j] = fb.out[j]; });
      fb.failed.forEach((j) => failed.push(i + j));
      if (fb.failed.length) errors.push('multicall: ' + String(e.message || e).slice(0, 60), ...fb.errors);
    }
  }));
  failed.sort((a, b) => a - b);
  return { out, failed, errors: [...new Set(errors)].slice(0, 3) };
}

// code of many addresses in ONE eth_call: init code (never deployed) that returns, per address, extcodesize + the first 23
// code bytes (enough to see an EIP-7702 delegation 0xef0100‖address). Returns code-like hex per address: '0x' (no code),
// the full 23-byte delegation, or '0xfe' (some other contract code).
async function codeOf(cx, chainId, addrs, { ms = 9000 } = {}) {
  const p2 = (n) => '61' + n.toString(16).padStart(4, '0');
  let h = '';
  addrs.forEach((a, j) => { const o = j * 64, A = '73' + a.slice(2); h += A + '3b' + p2(o) + '52' + '6017' + '6000' + p2(o + 32) + A + '3c'; });
  h += p2(addrs.length * 64) + '6000' + 'f3';
  const r = await rpcRetry(cx, chainId, 'eth_call', [{ data: '0x' + h }, 'latest'], { ms });
  const x = String(r || '').slice(2);
  if (x.length !== addrs.length * 128) throw new Error('code probe answered ' + x.length / 128 + ' of ' + addrs.length);
  return addrs.map((_, j) => {
    const size = Number(BigInt('0x' + x.slice(j * 128, j * 128 + 64))), head = x.slice(j * 128 + 64, j * 128 + 64 + 46);
    return size === 0 ? '0x' : size === 23 && head.startsWith('ef0100') ? '0x' + head : '0xfe';
  });
}

// ---------------- Blockscout v2 (bot-checked: a 403 challenge page is reported as "blocked", never worked around) ----------------
const bsState = new Map();   // chainId → { blockedUntil }
async function blockscout(cx, chainId, path, ms = 9000) {
  const c = chainOf(chainId);
  const st = bsState.get(c.id);
  if (st && Date.now() < st.blockedUntil) { const e = new Error('blockscout blocked'); e.blocked = true; throw e; }
  const r = await fetchJson(cx, c.blockscout + '/api/v2' + path, {}, ms);
  if (r.status === 403 || r.status === 429 || (!r.json && /text\/html/.test(r.ct))) {
    bsState.set(c.id, { blockedUntil: Date.now() + (r.status === 429 ? 60000 : 300000) });
    const e = new Error('blockscout ' + r.status + (r.json ? '' : ' (challenge page)')); e.blocked = true; throw e;
  }
  if (r.status === 404) return null;
  if (!r.ok || !r.json) throw new Error('blockscout http ' + r.status);
  return r.json;
}
const blockscoutState = (chainId) => { const st = bsState.get(Number(chainId)); return st && Date.now() < st.blockedUntil ? 'blocked' : 'ok'; };

// ---------------- ETH/USD (cached 60 s; Coinbase → Kraken → CoinGecko → Pons quoteUsd) ----------------
async function ethUsd(cx) {
  const v = await cached('ethusd', 60000, async () => {
    const tries = [
      ['coinbase', 'https://api.coinbase.com/v2/prices/ETH-USD/spot', (j) => Number(j && j.data && j.data.amount)],
      ['kraken', 'https://api.kraken.com/0/public/Ticker?pair=ETHUSD', (j) => { const r = j && j.result && Object.values(j.result)[0]; return Number(r && r.c && r.c[0]); }],
      ['coingecko', 'https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd', (j) => Number(j && j.ethereum && j.ethereum.usd)],
    ];
    for (const [name, url, pick] of tries) {
      try { const r = await fetchJson(cx, url, {}, 6000); const p = pick(r.json); if (p > 0) return { usd: p, source: name, t: nowS() }; } catch (e) { if (e.budget) break; }
    }
    const pons = stale('pons|list|mcap') || stale('pons|list|newest') || (budgetLeft(cx) > 8 ? await ponsList(cx, { sort: 'mcap' }).catch(() => null) : null);
    if (pons && pons.quoteUsd > 0) return { usd: pons.quoteUsd, source: 'pons', t: nowS() };
    return null;
  }).catch(() => null);
  return v || stale('ethusd') || null;
}

// latest Robinhood block (cached 2 s)
async function latestBlock(cx, chainId = ROBINHOOD) {
  return cached('head|' + chainId, 2000, async () => {
    const b = await rpc(cx, chainId, 'eth_getBlockByNumber', ['latest', false]);
    if (!b || !b.hash) throw new Error('no latest block');
    return { number: num(b.number), hash: b.hash, timestamp: num(b.timestamp), baseFeePerGas: b.baseFeePerGas ? big(b.baseFeePerGas) : null };
  });
}
