/* SPYNX engine · Pons launchpad (ponsfamily.com) read live: launch list + detail, normalised. DexScreener market data. */

const PONS_API = 'https://ponsfamily.com/api/launches';
const PONS_PAGE = 'https://ponsfamily.com/launchpad/';
const IPFS_GATEWAY = 'https://ipfs.io/ipfs/';
const FEED_TTL = 12000;   // ≤ 15 s

function ipfsUrl(u) {
  if (!u || typeof u !== 'string') return null;
  if (u.startsWith('ipfs://')) return IPFS_GATEWAY + u.slice(7).replace(/^ipfs\//, '');
  if (/^https:\/\//.test(u)) return u;
  if (/^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})/.test(u)) return IPFS_GATEWAY + u;
  return null;
}
const fnum = (x) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
function feeRecipientOf(L) {
  const f = L.fees || {};
  const type = f.recipient || null;               // as Pons reports it: 'creator', other values, or null (no creator fee recipient set)
  return { type: type || 'none', address: lowAddr(f.creatorRecipient || '') || null, distributor: lowAddr(f.distributor || '') || null };
}
// one launch → the normalised shape used by /api/feed and /api/token
function normLaunch(L) {
  const ca = lowAddr(L.address || '');
  const q = L.quote || {};
  const now = nowS();
  return {
    ca, name: L.name || null, symbol: L.symbol || null, artwork: ipfsUrl(L.artwork), stage: L.stage || null, protocol: L.protocol || null,
    createdAt: fnum(L.createdAt), ageSec: L.createdAt ? Math.max(0, now - Number(L.createdAt)) : null, graduatedAt: fnum(L.graduatedAt), lastTradeAt: fnum(L.lastTradeAt),
    // volUsd = 24 h volume summed over all the token's pairs (DexScreener; volScope says when it is the main pool only), filled by
    // withVolume(); Pons's own volumeUsd is not a 24 h figure (it swings between
    // all-time-like and 24 h-like values minute to minute), so it is never passed through
    priceUsd: fnum(L.priceUsd), mcapUsd: fnum(L.marketCapUsd), volUsd: null, volScope: null, volSource: null, volAgeSec: null, pairs: null, liqUsd: null, mainPool: null,
    trades: fnum(L.tradeCount),
    progress: fnum(L.progress), raisedQuote: fnum(L.raisedQuote), thresholdQuote: fnum(L.thresholdQuote),
    taxBps: fnum(L.creatorTaxBps), buyback: { enabled: !!L.buybackEnabled, lockedPct: fnum(L.buybackLockedPct) },
    quote: { symbol: q.symbol || null, address: lowAddr(q.address || '') || null, isNative: !!q.isNative, decimals: fnum(q.decimals) },
    feeRecipient: feeRecipientOf(L), deployer: lowAddr(L.deployer || '') || null,
    pons: ca ? PONS_PAGE + ca : null,
  };
}

// list: sort new (Pons "newest", 40 per page, cursor "createdAt.address"), volume (Pons "volume"), mcap (Pons default); q = Pons search
async function ponsList(cx, { sort = 'new', cursor = '', q = '' } = {}) {
  const ps = sort === 'new' ? 'newest' : sort === 'volume' ? 'volume' : '';
  const qs = new URLSearchParams({ limit: '40' });
  if (ps) qs.set('sort', ps);
  if (cursor) qs.set('cursor', cursor);
  if (q) qs.set('q', q);
  const key = 'pons|list|' + (ps || 'mcap') + (cursor || q ? '|' + qs.toString() : '');
  return cached(key, FEED_TTL, async () => {
    const r = await fetchJson(cx, PONS_API + '?' + qs.toString(), {}, 10000);
    if (!r.ok || !r.json || !Array.isArray(r.json.items)) throw new E(502, 'upstream', 'Pons did not answer. Try again in a few seconds.');
    const items = r.json.items;
    const quoteUsd = items.map((x) => Number(x.quoteUsd)).find((x) => x > 0) || null;
    return { items, nextCursor: r.json.nextCursor == null ? null : String(r.json.nextCursor), quoteUsd, t: nowS() };
  });
}
// detail (read live; cached 10 s). null when Pons does not know the address.
async function ponsDetail(cx, ca) {
  return cached('pons|detail|' + ca, 10000, async () => {
    const r = await fetchJson(cx, PONS_API + '/' + ca, {}, 10000);
    // Pons says "Unknown token." (404) or "Not a token address." (400) for addresses it does not know; anything else is "could not read"
    if ((r.status === 404 || r.status === 400) && r.json && typeof r.json.error === 'string' && /unknown token|not a token/i.test(r.json.error)) return null;
    if (r.ok && r.json && r.json.address) return r.json;
    throw new E(502, 'upstream', 'Pons could not be read (' + r.status + (r.json ? '' : ', not JSON') + ').');
  });
}

// ---------------- market data (24 h volume, liquidity, price change) ----------------
// A token trades in many pools (PONS: about 30 pairs on uniswap, ramses, aero, metric, …), so a token's 24 h volume is the SUM over
// all its Robinhood Chain pairs, never one pool's number:
// - all pairs: DexScreener /token-pairs/v1/robinhood/<ca> (one call per token; DexScreener lists up to 30 pairs, deepest first):
//   vol24h = Σ volume.h24 and liqUsd = Σ liquidity.usd over every pair where the token is base or quote (each pair once), buys/sells
//   summed (swapped where the token is the quote); price and price change come from the most liquid pair ("main pool");
// - main pool: DexScreener /tokens/v1/robinhood/<csv> (one batch call for ≤ 30 tokens, but only ONE pair per token): price, change,
//   mcap; its volume is used only labelled "main pool" until the token's all-pairs read arrives (or as the total when that read found
//   the token has exactly that one pair);
// - GeckoTerminal /tokens/multi/<csv> (batch) is the fallback for both; its volume_usd.h24 is already a token total ("all pools").
// Both providers rate-limit the shared Cloudflare Workers egress at times (HTTP 429, "error code: 1015"), so:
// - batches of ≤ 30 CAs, and at most MKT_PAIRS_K all-pairs reads per request, one after another, stopping at the first refusal (tokens never
//   heaviest first; for many tokens they run after the response, so the next request shows them);
// - a CA's main pool is re-read at most once a minute (MKT_FRESH; CAs without a pair: 5 min); its all-pairs total every 90 s when it
//   has several pairs (MKT_FULL_FRESH), every 15 min when it has one (MKT_PAIRS_RECHECK; the batch keeps that one pair current);
// - a 429/403 puts that source on backoff for this Cloudflare location (Retry-After, else 30 s doubling to 2 min; kept in D1 so every
//   isolate of the location sees it; other locations egress from other IPs and keep trying);
// - the last good value per CA is kept in D1 (one meta row, MKT_KEY) and served up to 30 min old with ageSec.
// Only values the engine read itself go into that cache (the browser's own reads never do).
const MKT_FRESH = 60, MKT_NONE_FRESH = 300, MKT_MAX_AGE = 1800, MKT_KEY = 'mkt|v2', MKT_MAX_CAS = 120;
const MKT_FULL_FRESH = 90, MKT_PAIRS_RECHECK = 900, MKT_PAIRS_K = 8, MKT_GT_OVER = 300;
// dexlatest = DexScreener's other batch endpoint (/latest/dex/tokens/<csv>, at most 30 pairs in all): a second door when tokens/v1 is limited
const MKT_SRC = { dexscreener: 'https://api.dexscreener.com/tokens/v1/robinhood/', dexlatest: 'https://api.dexscreener.com/latest/dex/tokens/',
  geckoterminal: 'https://api.geckoterminal.com/api/v2/networks/robinhood/tokens/multi/', dexpairs: 'https://api.dexscreener.com/token-pairs/v1/robinhood/' };
async function mktLoad(cx) {
  const hit = memo.get(MKT_KEY);
  if (hit && Date.now() < hit.exp) return hit.v;
  let st = {};
  try { const row = cx.env && cx.env.DB ? await metaGet(cx.env, MKT_KEY) : null; if (row && row.v) st = jp(row.v, {}) || {}; } catch (e) {}
  st = { v: st.v || {}, off: st.off || {} };
  memo.set(MKT_KEY, { v: st, exp: Date.now() + 5000 });
  return st;
}
const mktFresh = (e, t) => !!e && (t - e.t <= MKT_MAX_AGE || (!!e.A && t - e.A.t <= MKT_MAX_AGE));
async function mktSave(cx, st) {
  try {
    // merge what other isolates wrote meanwhile: per CA the newest main-pool read and the newest all-pairs read win; the longest backoff wins
    const row = cx.env && cx.env.DB ? await metaGet(cx.env, MKT_KEY) : null;
    const other = row && row.v ? jp(row.v, {}) || {} : {};
    for (const [a, e] of Object.entries(other.v || {})) {
      const mine = st.v[a];
      if (!e) continue;
      if (!mine) { st.v[a] = e; continue; }
      const main = mine.t >= e.t ? mine : e, A = !mine.A ? e.A : !e.A ? mine.A : mine.A.t >= e.A.t ? mine.A : e.A;
      st.v[a] = { ...main, A };
    }
    for (const [k, o] of Object.entries(other.off || {})) if (o && (!st.off[k] || (st.off[k].until || 0) < (o.until || 0))) st.off[k] = o;
  } catch (e) {}
  const t = nowS();
  for (const [a, e] of Object.entries(st.v)) if (!mktFresh(e, t)) delete st.v[a];
  for (const [k, o] of Object.entries(st.off)) if (!o || o.until + 3600 < t) delete st.off[k];
  memo.set(MKT_KEY, { v: st, exp: Date.now() + 5000 });
  if (cx.env && cx.env.DB) await metaSet(cx.env, MKT_KEY, JSON.stringify(st), t).catch(() => {});
}
const mktColo = (cx) => String((cx.req && cx.req.cf && cx.req.cf.colo) || 'x').slice(0, 8);
const mktPairId = (p) => (p && p.pairAddress ? lowAddr(p.pairAddress) || String(p.pairAddress).toLowerCase() : null);
// one DexScreener pair → a main-pool row
function mktPairRow(p, t) {
  const h = p.txns && p.txns.h24;
  return { s: 'dexscreener', t, p: fnum(p.priceUsd), l: fnum(p.liquidity && p.liquidity.usd), v: fnum(p.volume && p.volume.h24),
    c24: fnum(p.priceChange && p.priceChange.h24), c1: fnum(p.priceChange && p.priceChange.h1), m: fnum(p.marketCap), f: fnum(p.fdv),
    pr: mktPairId(p), dx: p.dexId || null, tb: h ? fnum(h.buys) : null, ts: h ? fnum(h.sells) : null, u: p.url || null };
}
const mktLiq = (p) => fnum(p && p.liquidity && p.liquidity.usd) || 0;
// one upstream call with this location's backoff: { r } | { err, limited?, off?, budget? }
async function mktCall(cx, st, src, url) {
  const t = nowS(), key = src + '|' + mktColo(cx), off = st.off[key];
  if (off && off.until > t) return { err: src + ' backing off ' + (off.until - t) + ' s', off: true };
  if (budgetLeft(cx) < 2) return { err: 'subrequest budget used', budget: true };
  let r;
  try { r = await fetchJson(cx, url, {}, 8000); }
  catch (e) { return { err: src + ' ' + String(e.message || e).slice(0, 40) }; }
  const why = src + ' http ' + r.status + ' ' + String(r.text || '').replace(/\s+/g, ' ').slice(0, 24).trim();
  if (r.status === 429 || r.status === 403 || /error code: 10\d\d/.test(String(r.text || '').slice(0, 200))) {
    const cur = st.off[key], now = nowS();
    if (cur && cur.until > now) return { err: why + ' (backing off ' + (cur.until - now) + ' s)', limited: true };   // a parallel call already set it
    const n = Math.min(((cur && cur.n) || 0) + 1, 6);
    const wait = Math.min(900, Math.max(Number(r.retryAfter) || 0, Math.min(120, 30 * 2 ** (n - 1))));
    st.off[key] = { until: now + wait, n };
    return { err: why + ' (backing off ' + wait + ' s)', limited: true };
  }
  if (off) delete st.off[key];
  return { r };
}
// batch answer → { rows: { ca: row }, complete } (complete: a CA missing from the answer has no pair) or null
function mktParse(src, r, t) {
  const rows = {};
  if (src === 'dexscreener' || src === 'dexlatest') {
    const list = src === 'dexscreener' ? r.json : r.json && r.json.pairs === null ? [] : r.json && r.json.pairs;
    if (!Array.isArray(list)) return null;
    for (const p of list) {
      if (!p || (p.chainId && p.chainId !== 'robinhood')) continue;
      const a = lowAddr((p.baseToken && p.baseToken.address) || '');
      if (!a) continue;
      if (rows[a] && mktLiq(p) <= (rows[a].l || 0)) continue;   // the deepest pair is the main pool
      rows[a] = mktPairRow(p, t);
    }
    return { rows, complete: src === 'dexscreener' || list.length < 30 };   // /latest/dex/tokens stops at 30 pairs
  }
  if (!r.json || !Array.isArray(r.json.data)) return null;
  for (const x of r.json.data) {
    const at = (x && x.attributes) || {}, a = lowAddr(at.address || '');
    if (!a) continue;
    // GeckoTerminal's token numbers are token totals (all pools); it has no main pool
    rows[a] = { s: 'geckoterminal', t, p: fnum(at.price_usd), l: null, v: null, c24: null, c1: null, m: fnum(at.market_cap_usd), f: fnum(at.fdv_usd),
      pr: null, dx: null, tb: null, ts: null, u: 'https://www.geckoterminal.com/robinhood/tokens/' + a,
      G: { s: 'geckoterminal', t, tc: t, n: null, v: fnum(at.volume_usd && at.volume_usd.h24), l: fnum(at.total_reserve_in_usd), tb: null, ts: null, pr: null } };
  }
  return { rows, complete: true };
}
// one batch (≤ 30 CAs), main pool: DexScreener, its second door, then GeckoTerminal; { rows, complete } or { error }
async function mktUpstream(cx, st, chunk) {
  const err = [];
  for (const src of ['dexscreener', 'dexlatest', 'geckoterminal']) {
    const g = await mktCall(cx, st, src, MKT_SRC[src] + chunk.join(','));
    if (g.budget) { err.push(g.err); break; }
    if (!g.r) { err.push(g.err); continue; }
    const out = mktParse(src, g.r, nowS());
    if (!out) { err.push(src + ' http ' + g.r.status); continue; }
    return out;
  }
  return { error: err.join('; ') };
}
// main-pool row into the cache; the all-pairs total (A) stays, and follows the batch when the token has only this one pair
function mktPutMain(st, a, row) {
  const old = st.v[a];
  let A = old && old.A;
  if (row.G) { if (!A || A.s !== 'dexscreener' || row.t - A.t > MKT_GT_OVER) A = row.G; }
  else if (A && A.s === 'dexscreener' && A.n === 1 && A.pr && A.pr === row.pr && row.t - (A.tc || 0) < MKT_PAIRS_RECHECK) A = { ...A, t: row.t, v: row.v, l: row.l, tb: row.tb, ts: row.ts };
  const e = { ...row, A };
  delete e.G;
  st.v[a] = e;
}
// all pairs of one token (DexScreener /token-pairs) → totals
function mktAgg(ca, list) {
  const seen = new Set();
  let n = 0, v = 0, l = 0, tb = 0, ts = 0, tx = false, best = null;
  for (const p of list) {
    if (!p || (p.chainId && p.chainId !== 'robinhood')) continue;
    const id = mktPairId(p), b = lowAddr((p.baseToken && p.baseToken.address) || ''), q = lowAddr((p.quoteToken && p.quoteToken.address) || '');
    if (!id || seen.has(id) || (b !== ca && q !== ca)) continue;   // each pair once, only pairs of this token
    seen.add(id); n++;
    v += fnum(p.volume && p.volume.h24) || 0;
    l += mktLiq(p);
    const h = p.txns && p.txns.h24;
    if (h) { tx = true; const bu = fnum(h.buys) || 0, se = fnum(h.sells) || 0; if (b === ca) { tb += bu; ts += se; } else { tb += se; ts += bu; } }
    if (b === ca && (!best || mktLiq(p) > mktLiq(best))) best = p;
  }
  return { n, v: Math.round(v * 100) / 100, l: Math.round(l * 100) / 100, tb: tx ? tb : null, ts: tx ? ts : null, best };
}
function mktPutAll(st, a, agg, t) {
  if (!agg.n) { st.v[a] = { s: 'none', t }; return; }
  const old = st.v[a], row = agg.best ? mktPairRow(agg.best, t) : null;
  const A = { s: 'dexscreener', t, tc: t, n: agg.n, v: agg.v, l: agg.l, tb: agg.tb, ts: agg.ts, pr: row ? row.pr : null };
  st.v[a] = { ...(row || (old && old.s !== 'none' ? old : { s: 'dexscreener', t, p: null, l: null, v: null, c24: null, c1: null, m: null, f: null, pr: null, dx: null, tb: null, ts: null, u: null })), A };
}
async function mktPairsRead(cx, st, a) {
  const g = await mktCall(cx, st, 'dexpairs', MKT_SRC.dexpairs + a);
  if (!g.r) return g;
  if (!g.r.ok || !Array.isArray(g.r.json)) return { err: 'dexpairs http ' + g.r.status };
  return { agg: mktAgg(a, g.r.json) };
}
// all-pairs totals for up to k due CAs (heaviest first); GeckoTerminal token totals when DexScreener refuses
async function mktAllPairs(cx, st, list, k) {
  const t = nowS();
  const due = list.filter((a) => {
    const e = st.v[a];
    if (e && e.s === 'none' && !e.A && t - e.t < MKT_NONE_FRESH) return false;   // no DexScreener pair at all
    const A = e && e.A;
    if (!A) return true;
    if (A.s !== 'dexscreener') return t - A.t >= MKT_FRESH;   // GeckoTerminal stood in: ask DexScreener again after a minute
    return A.n === 1 && A.pr ? t - (A.tc || A.t) >= MKT_PAIRS_RECHECK : t - A.t >= MKT_FULL_FRESH;
  });
  if (!due.length) return false;
  // heaviest first (a token not read yet counts with its main pool's volume): the top of the volume ranking stays current under rate limits
  const vol = (a) => { const e = st.v[a]; return (e && (e.A ? e.A.v : e.v)) || 0; };
  due.sort((x, y) => vol(y) - vol(x));
  const pick = due.slice(0, Math.max(0, Math.min(k, budgetLeft(cx) - 4)));
  // one after another, stopping at the first refusal: a burst of parallel calls is what trips the providers' limits on the shared egress
  let dirty = false, refused = false;
  for (const a of pick) {
    const g = await cached('mktp|' + a, 3000, () => mktPairsRead(cx, st, a));
    if (g.agg) { mktPutAll(st, a, g.agg, nowS()); dirty = true; continue; }
    if (g.limited) dirty = true;
    if (g.limited || g.off) { refused = true; break; }
    if (g.budget) break;
  }
  // DexScreener refused (or is backing off before any call): one GeckoTerminal batch for the due tokens that lack a usable total
  const offNow = st.off['dexpairs|' + mktColo(cx)];
  if (refused || (offNow && offNow.until > t)) {
    const need = due.filter((a) => { const A = st.v[a] && st.v[a].A; return !A || (A.s === 'dexscreener' ? t - A.t > MKT_GT_OVER : t - A.t >= MKT_FRESH); }).slice(0, 30);
    if (need.length) {
      const g = await cached('mktg|' + need.join(','), 3000, () => mktCall(cx, st, 'geckoterminal', MKT_SRC.geckoterminal + need.join(',')));
      dirty = true;
      const out = g.r ? mktParse('geckoterminal', g.r, nowS()) : null;
      if (out) for (const a of need) { const row = out.rows[a]; if (row && st.v[a]) st.v[a] = { ...st.v[a], A: row.G }; }
    }
  }
  return dirty;
}
const mktOut = (a, e, t) => {
  const A = e.A && t - e.A.t <= MKT_MAX_AGE ? e.A : null;
  const M = e.s !== 'none' && t - e.t <= MKT_MAX_AGE ? e : null;   // main pool (DexScreener) or token price (GeckoTerminal)
  const pool = M && M.pr ? { name: (M.dx || 'pool') + ' …' + String(M.pr).slice(-4), pair: M.pr, dex: M.dx, liquidityUsd: M.l, vol24hUsd: M.v, txns24h: M.tb != null || M.ts != null ? { buys: M.tb, sells: M.ts } : null, url: M.u } : null;
  return {
    src: A ? A.s : M ? M.s : null,
    // 24 h volume, liquidity and buys/sells: the token total (all pairs / all pools) when read, else the main pool only (volScope says which)
    vol24hUsd: A ? A.v : pool ? pool.vol24hUsd : null, liquidityUsd: A ? A.l : pool ? pool.liquidityUsd : null,
    volScope: A ? (A.s === 'geckoterminal' ? 'all pools' : 'all pairs') : pool ? 'main pool' : null, pairs: A ? A.n : null,
    txns24h: A ? (A.tb != null || A.ts != null ? { buys: A.tb, sells: A.ts } : null) : pool ? pool.txns24h : null,
    // price and price change: the main pool (most liquid pair); GeckoTerminal: the token price
    priceUsd: M ? M.p : null, change24hPct: M ? M.c24 : null, change1hPct: M ? M.c1 : null, mcapUsd: M ? M.m : null, fdvUsd: M ? M.f : null,
    priceScope: M ? (M.s === 'geckoterminal' ? 'token' : 'main pool') : null, priceSrc: M ? M.s : null,
    mainPool: pool, pair: M ? M.pr : null, dex: M ? M.dx : null, url: M ? M.u : null,
    ageSec: Math.max(0, t - (A ? A.t : M ? M.t : t)), priceAgeSec: M ? Math.max(0, t - M.t) : null,
  };
};
// "dexscreener h24 · 22 pairs" | "dexscreener h24 · main pool (uniswap …26ba)" | "geckoterminal h24 · all pools"
const mktLabel = (d) => (d ? d.src + ' h24 · ' + (d.volScope === 'all pairs' ? d.pairs + (d.pairs === 1 ? ' pair' : ' pairs') : d.volScope === 'main pool' && d.mainPool ? 'main pool (' + d.mainPool.name + ')' : d.volScope) : null);
// any number of CAs (≤ MKT_MAX_CAS re-read per call) → { map: { ca: market }, failed: null | 'why', known: CAs with any answer (pair or no pair) }
// opts.pairs: how many all-pairs reads this call may make (default MKT_PAIRS_K; 0 = price only, e.g. wallet holdings)
async function mktRead(cx, cas, opts = {}) {
  const list = [...new Set((cas || []).map((a) => lowAddr(a)).filter(Boolean))];
  const map = {};
  if (!list.length) return { map, failed: null, known: 0 };
  const st = await mktLoad(cx), k = opts.pairs != null ? opts.pairs : MKT_PAIRS_K;
  let failed = null, dirty = false;
  // one token (Radar, bot): its all-pairs read also brings the main pool, so it goes first and usually is the only call
  if (k && list.length === 1) dirty = (await mktAllPairs(cx, st, list, k)) || dirty;
  const t0 = nowS();
  const stale = list.filter((a) => { const e = st.v[a]; return !e || t0 - e.t >= (e.s === 'none' ? MKT_NONE_FRESH : MKT_FRESH); }).slice(0, MKT_MAX_CAS);
  for (let i = 0; i < stale.length; i += 30) {
    const chunk = stale.slice(i, i + 30);
    const offBefore = JSON.stringify(st.off);
    const got = await cached('mkt|' + chunk.join(','), 3000, () => mktUpstream(cx, st, chunk));
    if (JSON.stringify(st.off) !== offBefore) dirty = true;
    if (got.rows) { const t = nowS(); for (const a of chunk) { if (got.rows[a]) mktPutMain(st, a, got.rows[a]); else if (got.complete) mktPutMain(st, a, { s: 'none', t }); } dirty = true; }
    else failed = got.error || 'no answer';
  }
  // many tokens (feed, ticker): the all-pairs reads run after the response (waitUntil) and land in the cache for the next request
  if (k && list.length > 1) {
    if (cx.ctx && cx.ctx.waitUntil) cx.ctx.waitUntil(mktAllPairs(cx, st, list, k).then((d) => (d ? mktSave(cx, st) : null)).catch(() => {}));
    else dirty = (await mktAllPairs(cx, st, list, k)) || dirty;
  }
  if (dirty) await mktSave(cx, st);
  const t = nowS();
  let known = 0;
  for (const a of list) {
    const e = st.v[a];
    if (!mktFresh(e, t)) continue;
    known++;
    if (e.s !== 'none' || (e.A && t - e.A.t <= MKT_MAX_AGE)) map[a] = mktOut(a, e, t);
  }
  return { map, failed, known };
}
// tokens → { ca: market }; throws only when the upstreams failed and nothing at all is known for these CAs
async function dexTokens(cx, cas, opts) {
  const r = await mktRead(cx, cas, opts);
  if (r.failed && !r.known) throw new Error(r.failed);
  return r.map;
}

// 24 h volume that can be shown as 24 h: dropped when it is not believable (more than 50× the market cap)
const VOL_MAX_X_MCAP = 50;
function plausibleVol(v, mcap) {
  if (v == null || !Number.isFinite(v) || v < 0) return null;
  if (mcap != null && mcap > 0 && v > mcap * VOL_MAX_X_MCAP) return null;
  return v;
}
// fill volUsd (all pairs, or labelled main pool), pairs, liqUsd, change24hPct, volAgeSec of normalised launches from the market cache
async function withVolume(cx, items) {
  const cas = [...new Set(items.map((x) => x.ca).filter(Boolean))];
  const { map, failed } = await mktRead(cx, cas).catch((e) => ({ map: {}, failed: String((e && e.message) || e) }));
  let n = 0;
  for (const x of items) {
    const d = map[x.ca];
    x.volUsd = d ? plausibleVol(d.vol24hUsd, x.mcapUsd ?? d.mcapUsd) : null;
    x.volScope = x.volUsd != null ? d.volScope : null;
    x.volSource = x.volUsd != null ? mktLabel(d) : null;
    x.volAgeSec = x.volUsd != null ? d.ageSec : null;
    x.pairs = d && d.volScope === 'all pairs' ? d.pairs : null;
    x.mainPool = d && d.mainPool ? d.mainPool.name : null;   // "uniswap …26ba": the most liquid pair (price change comes from it)
    x.liqUsd = d ? d.liquidityUsd : null;
    x.change24hPct = d ? d.change24hPct : null;
    x.changeSource = x.change24hPct != null ? d.priceSrc + ' ' + d.priceScope : null;
    if (x.volUsd != null) n++;
  }
  if (failed && !n) cx.volUnread = true;   // nothing at all: neither a fresh read nor a last good value
  return items;
}
