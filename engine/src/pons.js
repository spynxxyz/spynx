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
    // volUsd = 24 h volume from DexScreener, filled by withVolume(); Pons's own volumeUsd is not a 24 h figure (it swings between
    // all-time-like and 24 h-like values minute to minute), so it is never passed through
    priceUsd: fnum(L.priceUsd), mcapUsd: fnum(L.marketCapUsd), volUsd: null, volSource: null, trades: fnum(L.tradeCount),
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

// Market data for up to 30 tokens on Robinhood Chain: DexScreener (chain id "robinhood") first. DexScreener rate-limits the
// shared Cloudflare Workers egress (HTTP 429, error 1015) at times, so on any failure the same list is read from
// GeckoTerminal (network "robinhood", tokens/multi). Every entry says where it came from (src).
async function dexTokens(cx, cas) {
  const list = [...new Set(cas.map((a) => a.toLowerCase()))].slice(0, 30);
  if (!list.length) return {};
  return cached('dex|' + list.join(','), 20000, async () => {
    let first;
    try { return await dexScreener(cx, list); } catch (e) { first = e; }
    if (budgetLeft(cx) < 2) throw first;
    try { return await geckoTokens(cx, list); }
    catch (e) { throw new Error('DexScreener ' + String(first.message || first).slice(0, 50) + '; GeckoTerminal ' + String(e.message || e).slice(0, 50)); }
  });
}
async function geckoTokens(cx, list) {
  const r = await fetchJson(cx, 'https://api.geckoterminal.com/api/v2/networks/robinhood/tokens/multi/' + list.join(','), {}, 9000);
  if (!r.json || !Array.isArray(r.json.data)) throw new Error('http ' + r.status);
  const out = {};
  for (const t of r.json.data) {
    const a = t && t.attributes && lowAddr(t.attributes.address || '');
    if (!a) continue;
    const at = t.attributes;
    out[a] = { src: 'geckoterminal', priceUsd: fnum(at.price_usd), liquidityUsd: fnum(at.total_reserve_in_usd), vol24hUsd: fnum(at.volume_usd && at.volume_usd.h24),
      change24hPct: null, change1hPct: null, mcapUsd: fnum(at.market_cap_usd), fdvUsd: fnum(at.fdv_usd), pair: null, dex: null, txns24h: null,
      url: 'https://www.geckoterminal.com/robinhood/tokens/' + a };
  }
  return out;
}
async function dexScreener(cx, list) {
  {
    const r = await fetchJson(cx, 'https://api.dexscreener.com/tokens/v1/robinhood/' + list.join(','), {}, 9000);
    const out = {};
    if (!Array.isArray(r.json)) throw new Error('http ' + r.status + ' ' + String(r.text || '').replace(/\s+/g, ' ').slice(0, 40));
    for (const p of r.json) {
      const a = p && p.baseToken && lowAddr(p.baseToken.address || '');
      if (!a) continue;
      const liq = fnum(p.liquidity && p.liquidity.usd) || 0;
      if (!out[a] || liq > (out[a].liquidityUsd || 0)) {
        out[a] = { src: 'dexscreener', priceUsd: fnum(p.priceUsd), liquidityUsd: liq, vol24hUsd: fnum(p.volume && p.volume.h24), change24hPct: fnum(p.priceChange && p.priceChange.h24),
          change1hPct: fnum(p.priceChange && p.priceChange.h1), mcapUsd: fnum(p.marketCap), fdvUsd: fnum(p.fdv), pair: lowAddr(p.pairAddress || '') || p.pairAddress || null,
          dex: p.dexId || null, txns24h: p.txns && p.txns.h24 ? { buys: p.txns.h24.buys, sells: p.txns.h24.sells } : null, url: p.url || null };
      }
    }
    return out;
  }
}

// 24 h volume that can be shown as 24 h: DexScreener h24, dropped when it is not believable (more than 50× the market cap)
const VOL_MAX_X_MCAP = 50;
function plausibleVol(v, mcap) {
  if (v == null || !Number.isFinite(v) || v < 0) return null;
  if (mcap != null && mcap > 0 && v > mcap * VOL_MAX_X_MCAP) return null;
  return v;
}
// fill volUsd (+ change24hPct) of normalised launches from DexScreener (30 tokens per request)
async function withVolume(cx, items) {
  const cas = [...new Set(items.map((x) => x.ca).filter(Boolean))];
  const dex = {};
  for (let i = 0; i < cas.length; i += 30) {
    if (budgetLeft(cx) < 3) { cx.volUnread = true; break; }
    Object.assign(dex, await dexTokens(cx, cas.slice(i, i + 30)).catch(() => { cx.volUnread = true; return {}; }));
  }
  for (const x of items) {
    const d = dex[x.ca];
    x.volUsd = d ? plausibleVol(d.vol24hUsd, x.mcapUsd ?? d.mcapUsd) : null;
    x.volSource = x.volUsd != null ? (d.src || 'dexscreener') + ' h24' : null;
    x.change24hPct = d ? d.change24hPct : null;
  }
  return items;
}
