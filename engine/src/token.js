/* SPYNX engine · Token Radar: Pons truth panel (read live), market, top holders with labels + exposure, flags. Launch Feed. */

const ZERO = '0x0000000000000000000000000000000000000000';
// Robinhood Chain contracts that hold liquidity or locked supply for many tokens (names as Blockscout shows them, checked 22 Dec 2026).
// Uniswap v4 keeps every v4 pool's tokens in one PoolManager (Pons V2 launches have a poolId, not a pool address).
const KNOWN_HOLDERS = {
  '0x8366a39cc670b4001a1121b8f6a443a643e40951': { label: 'pool', name: 'Uniswap v4 PoolManager' },
  '0x267444d099b10fb5ed7c3cc7b7c767adca574952': { label: 'locker', name: 'PonsV2LaunchLocker' },
  '0xd0f7d8c6e9f6d80c297bebe4f7fd1b9c8125c32f': { label: 'locker', name: 'RobinhoodLocker' },
  '0xa147624fd91da5586ed01506ddf598888e7a4631': { label: 'locker', name: 'RobshooterLiquidityLocker' },
};
const BURNS = new Set([ZERO, '0x000000000000000000000000000000000000dead', '0xdead000000000000000042069420694206942069']);
function abiString(h) {
  const s = String(h || '0x').slice(2);
  if (!s) return null;
  try {
    if (s.length === 64) { const b = NB.hexToBytes(s.replace(/(00)+$/, '')); return new TextDecoder().decode(b) || null; }
    const off = parseInt(s.slice(0, 64), 16) * 2, len = parseInt(s.slice(off, off + 64), 16);
    if (!Number.isFinite(len) || len > 256) return null;
    return new TextDecoder().decode(NB.hexToBytes(s.slice(off + 64, off + 64 + len * 2))) || null;
  } catch (e) { return null; }
}
const balData = (a) => '0x70a08231' + a.slice(2).padStart(64, '0');

async function apiToken(cx, url) {
  const ca = checkAddress(url.searchParams.get('ca'), 'ca');
  const given = String(url.searchParams.get('holders') || '').split(/[\s,]+/).filter(Boolean);
  if (given.length > 60) throw new E(400, 'bad_request', 'At most 60 holder addresses.');
  const givenAddrs = [...new Set(given.map((a) => checkAddress(a, 'holder address')))];
  const key = 'token|' + ca + (givenAddrs.length ? '|' + givenAddrs.join(',') : '');
  const r = await cached(key, 20000, () => tokenFresh(cx, ca, givenAddrs));
  // keep the last full Radar run per CA (holders came from a browser, every balance and key was re-read here) for the Telegram /radar
  if (givenAddrs.length && Array.isArray(r.holders) && r.holders.length && !r.partial && cx.env.DB && cx.ctx && cx.ctx.waitUntil) cx.ctx.waitUntil(radarKeep(cx.env, r).catch(() => {}));
  return r;
}
async function radarKeep(env, r) {
  const k = 'radarkeep|' + r.ca, hit = memo.get(k);
  if (hit && Date.now() < hit.exp) return;   // at most one write per CA per 5 min per isolate
  memo.set(k, { v: 1, exp: Date.now() + 300000 });
  const m = r.metrics || {};
  const top = r.holders.slice(0, 5).map((h) => ({ pct: h.pct, label: (h.labels || [])[0] || null, status: h.status || null }));
  await metaSet(env, 'radar|' + r.ca, JSON.stringify({ exposedPct: m.exposedPct, listedPct: m.listedPct, top10PctExPools: m.top10PctExPools, poolsAndLockersPct: m.poolsAndLockersPct, holders: r.holders.length, top }));
}

// [code, name(), symbol(), decimals(), totalSupply()]: getCode + one Multicall3 request; a plain batch as fallback.
// Throws when the reads failed (so a read failure is never reported as "not a token").
const BASIC_SELS = ['0x06fdde03', '0x95d89b41', '0x313ce567', '0x18160ddd'];
async function tokenBasics(cx, ca) {
  const [code, m] = await Promise.all([rpcRetry(cx, ROBINHOOD, 'eth_getCode', [ca, 'latest']), multicall(cx, ROBINHOOD, BASIC_SELS.map((d) => [ca, d]))]);
  if (!m.failed.length) return [code, ...m.out];
  const b = await rpcMany(cx, ROBINHOOD, BASIC_SELS.map((d) => ['eth_call', [{ to: ca, data: d }, 'latest']]));
  if (b.failed.length) throw new Error('token reads failed: ' + [...m.errors, ...b.errors].join('; ').slice(0, 120));
  return [code, ...b.out];
}

async function tokenFresh(cx, ca, givenAddrs) {
  const errors = [], notes = [], t0 = Date.now(), timing = {};
  const lap = (k) => () => { timing[k] = Date.now() - t0; };
  // holder balances (caller list) start at once, next to the other reads
  const balP = givenAddrs.length ? multicall(cx, ROBINHOOD, givenAddrs.map((a) => [ca, balData(a)])).finally(lap('holderBalances')) : null;
  const [pons, basics, dexMap, bsHolders, bsInfo] = await Promise.all([
    ponsDetail(cx, ca).catch((e) => { errors.push('Pons: ' + String(e.message || e).slice(0, 80)); return undefined; }).finally(lap('pons')),
    tokenBasics(cx, ca).catch((e) => { errors.push('RPC: ' + String(e.message || e).slice(0, 120)); return null; }).finally(lap('rpc')),
    dexTokens(cx, [ca]).catch((e) => { errors.push('Market data: ' + String(e.message || e).slice(0, 120)); return {}; }).finally(lap('dexscreener')),
    givenAddrs.length ? Promise.resolve(null) : blockscout(cx, ROBINHOOD, '/tokens/' + ca + '/holders').catch((e) => { notes.push('Holders: Blockscout ' + (e.blocked ? 'is not reachable from the engine (bot check)' : 'error: ' + String(e.message).slice(0, 60)) + '.'); return null; }),
    blockscout(cx, ROBINHOOD, '/tokens/' + ca).catch(() => null).finally(lap('blockscout')),
  ]);
  if (!basics) throw new E(502, 'upstream', 'Robinhood Chain RPC did not answer. Try again in a few seconds.');
  const code = String(basics[0] || '0x');
  if (code === '0x' || code === '0x0') throw new E(404, 'not_a_token', 'There is no contract at this address on Robinhood Chain.');
  const decimals = basics[3] && basics[3] !== '0x' ? num(basics[3]) : (pons ? Number(pons.decimals || 18) : 18);
  const supplyRaw = basics[4] && basics[4] !== '0x' ? big(basics[4]) : null;
  if (supplyRaw == null && !pons) throw new E(404, 'not_a_token', 'That contract does not answer totalSupply(), so it is not an ERC-20 token.');
  const L = pons ? normLaunch(pons) : null;
  const dex = dexMap[ca] || null;

  // ---- Pons truth panel (verbatim from Pons, read live) ----
  const ponsPanel = pons ? {
    isPons: true, url: PONS_PAGE + ca, protocol: pons.protocol || null, stage: pons.stage || null,
    quote: L.quote, feeRecipient: L.feeRecipient, fees: pons.fees || null, creatorTaxBps: fnum(pons.creatorTaxBps),
    deployer: L.deployer, buyback: L.buyback, socials: pons.socials || null,
    createdAt: L.createdAt, graduatedAt: L.graduatedAt, launchedBlock: fnum(pons.launchedBlock), factory: lowAddr(pons.factory || '') || null,
    curve: lowAddr(pons.curve || '') || null, pool: lowAddr(pons.pool || '') || null, poolId: pons.poolId || null,
    progress: L.progress, raisedQuote: L.raisedQuote, thresholdQuote: L.thresholdQuote, whitelisted: pons.whitelisted == null ? null : !!pons.whitelisted,
    readAt: nowS(), source: PONS_API + '/' + ca,
  } : { isPons: pons === null ? false : null, url: null, note: pons === null ? 'Pons does not know this token (not a Pons launch).' : 'Pons could not be read right now.' };

  // ---- market ----
  const market = {
    priceUsd: (L && L.priceUsd) ?? (dex && dex.priceUsd) ?? null,
    mcapUsd: (L && L.mcapUsd) ?? (dex && (dex.mcapUsd || dex.fdvUsd)) ?? null,
    // vol24hUsd, liquidityUsd (= liqUsd) and txns24h: summed over all the token's pairs; volScope 'all pairs' (pairs = how many),
    // 'all pools' (GeckoTerminal token total) or 'main pool' (only the most liquid pair was read so far)
    vol24hUsd: dex ? plausibleVol(dex.vol24hUsd, (L && L.mcapUsd) ?? dex.mcapUsd ?? dex.fdvUsd) : null,
    volScope: dex ? dex.volScope : null, pairs: dex ? dex.pairs : null,
    liquidityUsd: dex ? dex.liquidityUsd : null, liqUsd: dex ? dex.liquidityUsd : null,
    change1hPct: dex ? dex.change1hPct : null, change24hPct: dex ? dex.change24hPct : null,   // price change: main pool (most liquid pair)
    txns24h: dex ? dex.txns24h : null, trades: L ? L.trades : null, ageSec: dex ? dex.ageSec : null,   // ageSec: how old the volume numbers are (last good read, ≤ 30 min)
    mainPool: dex ? dex.mainPool : null,   // the most liquid pair alone: { pair, dex, liquidityUsd, vol24hUsd, txns24h, url }
    pair: dex ? dex.pair : null, dex: dex ? dex.dex : null, dexUrl: dex ? dex.url : null,
    chart: 'https://www.geckoterminal.com/robinhood/tokens/' + ca,
    sources: { price: L && L.priceUsd != null ? 'pons' : dex && dex.priceSrc ? dex.priceSrc + ' ' + dex.priceScope : null, mcap: L && L.mcapUsd != null ? 'pons' : dex ? dex.priceSrc : null,
      vol24h: dex && dex.vol24hUsd != null ? dex.src : null, liquidity: dex && dex.liquidityUsd != null ? dex.src : null,
      change: dex && dex.change24hPct != null ? dex.priceSrc + ' main pool' : null, scope: dex ? mktLabel(dex) : null },
  };

  // ---- holders ----
  const supply = supplyRaw != null ? supplyRaw : (pons && pons.totalSupply ? BigInt(Math.round(Number(pons.totalSupply))) * 10n ** BigInt(decimals) : null);
  let holders = null, holdersSource = null, holdersUnread = [];
  const named = {};
  if (bsHolders && Array.isArray(bsHolders.items)) {
    holders = bsHolders.items.map((h) => {
      const a = lowAddr((h.address && (h.address.hash || h.address.address_hash)) || '');
      if (a && h.address && h.address.name) named[a] = h.address.name;
      return a ? { address: a, raw: big('0x' + BigInt(h.value || '0').toString(16)), bsContract: h.address ? !!h.address.is_contract : null } : null;
    }).filter(Boolean);
    holdersSource = 'blockscout';
  } else if (givenAddrs.length) {
    // one Multicall3 request (retried); balances that could not be read are listed in holdersUnread and reported in errors
    const bal = await balP;
    holdersUnread = bal.failed.map((i) => givenAddrs[i]);
    if (holdersUnread.length < givenAddrs.length) {
      holders = givenAddrs.map((a, i) => ({ address: a, raw: bal.out[i] === undefined ? null : big(bal.out[i]) })).filter((h) => h.raw != null && h.raw > 0n)
        .sort((x, y) => (y.raw > x.raw ? 1 : y.raw < x.raw ? -1 : 0));
      holdersSource = 'caller-list, balances re-read on-chain';
    }
    if (holdersUnread.length) errors.push('Holders: ' + holdersUnread.length + ' of ' + givenAddrs.length + ' balances could not be read (' + bal.errors.join('; ').slice(0, 120) + '); listed in holdersUnread.');
  }
  const ponsCurve = ponsPanel.curve, ponsPool = ponsPanel.pool, deployer = ponsPanel.deployer || null, feeTo = ponsPanel.feeRecipient ? ponsPanel.feeRecipient.address : null;
  let rows = holders ? [] : null, metrics = { exposedPct: null, exposedPctOfListed: null, top10Pct: null, top10PctExPools: null, poolsAndLockersPct: null, deployerPct: null, listedPct: null };
  if (holders && !holders.length) notes.push('None of the listed addresses holds this token.');
  if (holders && holders.length && supply && supply > 0n) {
    const top = holders.slice(0, 50);
    const exp = await exposureOf(cx, top.map((h) => h.address)).catch((e) => { const x = top.map((h) => ({ address: h.address, kind: null, nonce: null, exposed: null, error: true })); x.failed = x.length; x.errors = [String(e.message || e).slice(0, 80)]; return x; });
    lap('exposure')();
    if (exp.failed) errors.push('Holder exposure: ' + exp.failed + ' of ' + top.length + ' addresses could not be read (' + exp.errors.join('; ').slice(0, 120) + '); their status is null.');
    const pct = (raw) => Number((raw * 10000000n) / supply) / 100000;
    rows = top.map((h, i) => {
      const e = exp[i] || {}, labels = [];
      if (BURNS.has(h.address)) labels.push('burn');
      if (h.address === ca) labels.push('token-contract');
      if (ponsCurve && h.address === ponsCurve) labels.push('pons-curve');
      if (ponsPool && h.address === ponsPool) labels.push('pool');
      if (market.pair && h.address === market.pair) labels.push('pool');
      const known = KNOWN_HOLDERS[h.address];
      if (known && !labels.includes(known.label)) labels.push(known.label);
      if (/pool ?manager|pair|uniswap|router|vault/i.test(named[h.address] || '') && !labels.includes('pool')) labels.push('pool');
      if (/locker|lock/i.test(named[h.address] || '') && !labels.includes('locker')) labels.push('locker');
      if (deployer && h.address === deployer) labels.push('deployer');
      if (feeTo && h.address === feeTo) labels.push('fee-recipient');
      if (e.kind === 'contract' && !labels.some((l) => ['pool', 'locker', 'pons-curve', 'token-contract'].includes(l))) labels.push('contract');
      if (e.kind === 'delegated-7702') labels.push('7702-delegated');
      const status = labels.includes('burn') ? 'BURN' : e.kind == null ? null : e.kind === 'contract' ? 'CONTRACT' : e.exposed ? 'EXPOSED' : 'SEALED';
      return { rank: i + 1, address: h.address, balance: units(h.raw, decimals), pct: round(pct(h.raw), 4), labels, name: named[h.address] || (known ? known.name : null), kind: e.kind || null, nonce: e.nonce == null ? null : e.nonce, status,
        url: CHAINS[ROBINHOOD].explorer + '/address/' + h.address };
    });
    const sum = (f) => round(rows.filter(f).reduce((s, r) => s + (r.pct || 0), 0), 4);
    const isPool = (r) => ['pool', 'locker', 'pons-curve', 'burn', 'token-contract'].some((l) => r.labels.includes(l));
    metrics.listedPct = sum(() => true);
    metrics.exposedPct = sum((r) => r.status === 'EXPOSED');
    metrics.exposedPctOfListed = metrics.listedPct ? round((metrics.exposedPct / metrics.listedPct) * 100, 2) : null;
    metrics.top10Pct = round(rows.slice(0, 10).reduce((s, r) => s + (r.pct || 0), 0), 4);
    metrics.top10PctExPools = round(rows.filter((r) => !isPool(r)).slice(0, 10).reduce((s, r) => s + (r.pct || 0), 0), 4);
    metrics.poolsAndLockersPct = sum(isPool);
  }
  if (deployer && supply && supply > 0n) {
    const inRows = rows && rows.find((r) => r.address === deployer);
    if (inRows) metrics.deployerPct = inRows.pct;
    else if (budgetLeft(cx) > 2) {
      const b = await rpc(cx, ROBINHOOD, 'eth_call', [{ to: ca, data: balData(deployer) }, 'latest']).catch((e) => { errors.push('Deployer balance: ' + String(e.message || e).slice(0, 80)); return null; });
      if (b != null) metrics.deployerPct = round(Number((big(b) * 10000000n) / supply) / 100000, 4);
    }
  }

  // ---- flags (facts, not advice) ----
  const flags = [];
  const flag = (code, level, text) => flags.push({ code, level, text });
  if (!pons) flag(pons === null ? 'not_pons' : 'pons_unread', 'info', pons === null ? 'Not a Pons launch: there are no Pons settings to read.' : 'Pons could not be read right now.');
  if (ponsPanel.creatorTaxBps > 0) flag('creator_tax', 'warn', 'Creator tax of ' + (ponsPanel.creatorTaxBps / 100) + '% on trades (read live from Pons).');
  if (ponsPanel.stage === 'curve') flag('bonding_curve', 'info', 'Still on the Pons bonding curve (not graduated).');
  if (ponsPanel.buyback && ponsPanel.buyback.enabled) flag('buyback', 'info', 'Pons buyback is enabled for this token.');
  if (metrics.deployerPct != null && metrics.deployerPct >= 5) flag('deployer_share', 'warn', 'The deployer holds ' + metrics.deployerPct + '% of supply.');
  if (metrics.top10PctExPools != null && metrics.top10PctExPools >= 50) flag('concentration', 'warn', 'The 10 largest holders outside pools and lockers hold ' + metrics.top10PctExPools + '% of supply.');
  if (market.liquidityUsd != null && market.liquidityUsd < 5000) flag('thin_liquidity', 'warn', (market.volScope === 'main pool' ? 'Main pool liquidity' : 'Liquidity') + ' is under $5,000 (' + (market.sources.liquidity === 'geckoterminal' ? 'GeckoTerminal, all pools' : market.volScope === 'all pairs' ? 'DexScreener, all ' + market.pairs + (market.pairs === 1 ? ' pair' : ' pairs') : 'DexScreener, main pool' + (market.mainPool ? ' ' + market.mainPool.name : '')) + ').');
  if (metrics.exposedPct != null && metrics.exposedPct >= 50) flag('exposed_supply', 'info', metrics.exposedPct + '% of supply sits in wallets whose public key is on-chain (quantum-exposed).');
  if (!holders) flag('holders_unread', 'info', givenAddrs.length ? 'Holder balances could not be read from Robinhood Chain RPC right now (see errors); try again.' : 'Holder list not read by the engine; the site can read it in the browser (see API.md, browser fallback).');
  else if (holdersUnread.length) flag('holders_partial', 'info', holdersUnread.length + ' of the listed holders could not be read right now (holdersUnread); the table shows the rest.');

  return {
    ca, chainId: ROBINHOOD, name: (L && L.name) || abiString(basics[1]), symbol: (L && L.symbol) || abiString(basics[2]), decimals,
    totalSupply: supply != null ? units(supply, decimals) : null, artwork: L ? L.artwork : null,
    holdersCount: bsInfo && bsInfo.holders_count != null ? Number(bsInfo.holders_count) : bsInfo && bsInfo.holders != null ? Number(bsInfo.holders) : null,
    pons: ponsPanel, market, holders: rows, holdersSource, holdersUnread, metrics, flags,
    explorer: CHAINS[ROBINHOOD].explorer + '/token/' + ca, buy: pons ? PONS_PAGE + ca : null,
    partial: errors.length > 0, errors, notes, subrequests: cx.sub, ms: Date.now() - t0, timing, ts: nowS(),
  };
}

// ---------------- Launch Feed ----------------
const FEED_FILTERS = 'stage (curve|graduated), quote (eth|other), maxTax (bps), minVol (USD, 24 h volume summed over all pairs: DexScreener, GeckoTerminal fallback; volScope says when it is the main pool only), minMcap (USD), q (search)';
async function apiFeed(cx, url) {
  const sp = url.searchParams;
  const sort = ['new', 'volume', 'mcap'].includes(sp.get('sort')) ? sp.get('sort') : 'new';
  const limit = clampInt(sp.get('limit'), 1, 40, 40);
  const cursor = String(sp.get('cursor') || '').slice(0, 80);
  if (cursor && !/^[0-9a-zA-Z.]+$/.test(cursor)) throw new E(400, 'bad_request', 'cursor is the nextCursor value of a previous page.');
  const q = String(sp.get('q') || '').trim().slice(0, 40);
  const L = await ponsList(cx, { sort, cursor, q });
  let src = L.items;
  // Movers: Pons's own volume ranking is not a 24 h ranking, so the candidates are its volume list plus the top 40 by market cap,
  // ranked by 24 h volume over all pairs (DexScreener, GeckoTerminal fallback; nulls last)
  if (sort === 'volume' && !cursor && !q) {
    const M = await ponsList(cx, { sort: 'mcap' }).catch(() => null);
    if (M) { const seen = new Set(src.map((x) => lowAddr(x.address || ''))); src = src.concat(M.items.filter((x) => !seen.has(lowAddr(x.address || '')))); }
  }
  let items = await withVolume(cx, src.map(normLaunch).filter((x) => x.ca));
  const total = items.length;
  const stage = sp.get('stage'), quote = String(sp.get('quote') || '').toLowerCase();
  const maxTax = sp.get('maxTax') != null ? Number(sp.get('maxTax')) : null, minVol = Number(sp.get('minVol') || 0), minMcap = Number(sp.get('minMcap') || 0);
  if (stage) items = items.filter((x) => x.stage === stage);
  if (quote === 'eth') items = items.filter((x) => ['ETH', 'WETH'].includes(String(x.quote.symbol || '').toUpperCase()));
  else if (quote === 'other') items = items.filter((x) => !['ETH', 'WETH'].includes(String(x.quote.symbol || '').toUpperCase()));
  if (maxTax != null && Number.isFinite(maxTax)) items = items.filter((x) => (x.taxBps || 0) <= maxTax);
  if (minVol > 0) items = items.filter((x) => (x.volUsd || 0) >= minVol);
  if (minMcap > 0) items = items.filter((x) => (x.mcapUsd || 0) >= minMcap);
  if (sort === 'new') items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (sort === 'volume') items.sort((a, b) => (b.volUsd ?? -1) - (a.volUsd ?? -1));
  if (cx.ctx && cx.ctx.waitUntil && cx.env.DB && !cursor && !q) cx.ctx.waitUntil(noteLaunches(cx.env, L.items).catch(() => {}));
  return { sort, items: items.slice(0, limit), count: Math.min(limit, items.length), pageSize: total, filtered: total - items.length, nextCursor: L.nextCursor,
    quoteUsd: L.quoteUsd, source: PONS_API, cachedAt: L.t, ts: nowS(), filters: FEED_FILTERS,
    volUnread: !!cx.volUnread };   // true: DexScreener and GeckoTerminal both refused the engine this time (volUsd null for that reason)
}
// remember launches seen (for /api/stats); one write batch per new set, at most every 60 s per isolate
let lastNote = 0;
async function noteLaunches(env, items) {
  if (Date.now() - lastNote < 60000) return;
  lastNote = Date.now();
  const t = nowS();
  const st = items.filter((x) => lowAddr(x.address || '')).slice(0, 40)
    .map((x) => env.DB.prepare('INSERT OR IGNORE INTO launches (ca, created_at, first_seen) VALUES (?, ?, ?)').bind(lowAddr(x.address), Number(x.createdAt) || null, t));
  if (st.length) await env.DB.batch(st);
}
