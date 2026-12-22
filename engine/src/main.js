/* SPYNX engine · router, health, chain ticker, stats, edge cache, lazy Q-Seed, deep links, Pages entry point. Contract: ../API.md */

async function apiChain(cx) {
  return cached('chain', 2500, async () => {
    const [r, price] = await Promise.all([
      rpcBatch(cx, ROBINHOOD, [['eth_getBlockByNumber', ['latest', false]], ['eth_gasPrice', []]]),
      ethUsd(cx),
    ]);
    const b = r[0];
    if (!b || !b.hash) throw new E(502, 'upstream', 'Robinhood Chain RPC did not answer. Try again in a few seconds.');
    memo.set('head|' + ROBINHOOD, { v: { number: num(b.number), hash: b.hash, timestamp: num(b.timestamp), baseFeePerGas: b.baseFeePerGas ? big(b.baseFeePerGas) : null }, exp: Date.now() + 2000 });
    const gas = r[1] ? Number(big(r[1])) / 1e9 : null, base = b.baseFeePerGas ? Number(big(b.baseFeePerGas)) / 1e9 : null;
    return { chainId: ROBINHOOD, block: num(b.number), blockHash: String(b.hash).toLowerCase(), blockTime: num(b.timestamp), ageSec: Math.max(0, nowS() - num(b.timestamp)),
      gasGwei: gas, baseFeeGwei: base, txCount: Array.isArray(b.transactions) ? b.transactions.length : null,
      ethUsd: price ? round(price.usd, 2) : null, ethUsdSource: price ? price.source : null, explorer: CHAINS[ROBINHOOD].explorer + '/block/' + num(b.number), ts: nowS() };
  });
}

async function apiStats(cx) {
  return cached('stats', 30000, async () => {
    const env = cx.env;
    const [a, b, c, d, e] = await env.DB.batch([
      env.DB.prepare('SELECT COUNT(*) AS n FROM scanned'),
      env.DB.prepare("SELECT n FROM counters WHERE k = 'scans'"),
      env.DB.prepare('SELECT COUNT(*) AS n FROM bindings'),
      env.DB.prepare('SELECT COUNT(*) AS n, MAX(n) AS last FROM pulses'),
      env.DB.prepare('SELECT COUNT(*) AS n FROM launches'),
    ]);
    const one = (x, k = 'n') => (x && x.results && x.results[0] ? x.results[0][k] || 0 : 0);
    return { walletsScanned: one(a), scans: one(b), bindings: one(c), pulses: one(d), lastPulse: d.results && d.results[0] ? d.results[0].last : null, launchesSeen: one(e),
      note: 'walletsScanned counts distinct addresses (stored as salted hashes); launchesSeen counts Pons launches the engine has read since it went live.', ts: nowS() };
  });
}

async function apiHealth(cx, url) {
  const env = cx.env, s = signerOf(env);
  const out = { ok: true, name: 'SPYNX engine', version: ENGINE_VERSION, issuer: ISSUER, chainId: ROBINHOOD, signer: s ? s.address : null, time: nowS(),
    db: null, receipts: s ? 'every JSON response ends with "receipt": EIP-191 personal_sign by the signer above' : 'signer not configured' };
  try { await env.DB.prepare('SELECT 1').first(); out.db = 'ok'; } catch (e) { out.db = 'error'; out.ok = false; }
  if (url.searchParams.get('deep') === '1') {
    limit(cx, 'deep', 4, 60000);
    const probe = async (name, u, opts, test) => {
      const t0 = Date.now();
      try { const r = await fetchJson(cx, u, opts || {}, 8000); const okv = test(r); return [name, { ok: !!okv, status: r.status, ms: Date.now() - t0, ...(okv ? {} : { sample: String(r.text || '').slice(0, 80) }) }]; }
      catch (e) { return [name, { ok: false, error: String(e.message || e).slice(0, 80), ms: Date.now() - t0 }]; }
    };
    const rpcBody = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) };
    const isRpc = (r) => r.json && typeof r.json.result === 'string';
    const checks = [
      ...CHAINS[ROBINHOOD].rpcs.map((u) => probe('rpc ' + new URL(u).host, u, rpcBody, isRpc)),
      ...CHAIN_ORDER.map((id) => probe('blockscout ' + CHAINS[id].key, CHAINS[id].blockscout + '/api/v2/stats', {}, (r) => r.json && r.json.total_blocks != null)),
      probe('pons', PONS_API + '?limit=1', {}, (r) => r.json && Array.isArray(r.json.items)),
      probe('pons detail', PONS_API + '/0x39dbed3a2bd333467115de45665cc57f813c4571', {}, (r) => r.json && r.json.address),
      probe('dexscreener', 'https://api.dexscreener.com/tokens/v1/robinhood/0x39dbed3a2bd333467115de45665cc57f813c4571', {}, (r) => Array.isArray(r.json)),
      probe('routescan', 'https://api.routescan.io/v2/network/mainnet/evm/1/etherscan/api?module=proxy&action=eth_blockNumber', {}, (r) => r.json && typeof r.json.result === 'string'),
      probe('coinbase', 'https://api.coinbase.com/v2/prices/ETH-USD/spot', {}, (r) => r.json && r.json.data && r.json.data.amount),
      probe('kraken', 'https://api.kraken.com/0/public/Ticker?pair=ETHUSD', {}, (r) => r.json && r.json.result),
      probe('qrng', 'https://lfdr.de/qrng_api/qrng?length=1&format=HEX', {}, (r) => r.json && typeof r.json.qrn === 'string'),
    ];
    out.upstreams = Object.fromEntries(await Promise.all(checks));
  }
  if (url.searchParams.get('deep') === 'batch') {
    // how each Robinhood Chain RPC treats a batch right now (size = min(20, its limit)); answers 'answered' of 'size'
    limit(cx, 'deep', 4, 60000);
    const ca = '0x39dbed3a2bd333467115de45665cc57f813c4571';
    out.batches = Object.fromEntries(await Promise.all(CHAINS[ROBINHOOD].rpcs.map(async (u) => {
      const n = Math.min(20, maxBatch(u)), t0 = Date.now();
      const body = JSON.stringify(Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'eth_call', params: [{ to: ca, data: '0x70a08231' + (i + 1).toString(16).padStart(64, '0') }, 'latest'] })));
      try {
        const r = await fetchJson(cx, u, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, 8000);
        const arr = Array.isArray(r.json) ? r.json : [];
        const errs = arr.filter((x) => x && x.error).map((x) => String(x.error.message).slice(0, 70));
        return [new URL(u).host, { status: r.status, size: n, answered: arr.filter((x) => x && 'result' in x).length, error: errs[0] || (Array.isArray(r.json) ? null : String(r.text || '').slice(0, 70)), ms: Date.now() - t0 }];
      } catch (e) { return [new URL(u).host, { size: n, answered: 0, error: String(e.message || e).slice(0, 70), ms: Date.now() - t0 }]; }
    })));
  }
  return out;
}

// ---------------- edge cache (Cache API; a no-op where it is not available) ----------------
async function edge(cx, ttl, produce) {
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const key = new Request(cx.url.toString(), { method: 'GET' });
  if (cache) {
    const hit = await cache.match(key).catch(() => null);
    if (hit) { const r = new Response(hit.body, hit); r.headers.set('x-spynx-cache', 'hit'); return r; }
  }
  const res = await produce();
  if (cache && res.status === 200 && /^public/.test(res.headers.get('cache-control') || '') && cx.ctx && cx.ctx.waitUntil) cx.ctx.waitUntil(cache.put(key, res.clone()).catch(() => {}));
  return res;
}

// ---------------- router ----------------
async function routeApi(cx) {
  const { req, url } = cx, m = req.method;
  const p = url.pathname.replace(/\/+$/, '') || '/';
  // a partial answer (some upstream read failed) is never cached at the edge, so a retry gets a fresh try
  const ok = (obj, ttl) => J(cx, obj, 200, ttl && !(obj && obj.partial) ? cacheHdr(ttl) : {});
  if (m === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (m === 'GET' || m === 'HEAD') {
    switch (p) {
      case '/api/health': limit(cx, 'gen', 300, 60000); return ok(await apiHealth(cx, url));
      case '/api/chain': limit(cx, 'chain', 240, 60000); return edge(cx, 3, async () => ok(await apiChain(cx), 3));
      case '/api/scan': {
        limit(cx, 'scan', 20, 60000);
        const tx = String(url.searchParams.get('tx') || '').trim().toLowerCase();
        if (tx && !HASH.test(tx)) throw new E(400, 'bad_request', 'tx must be a transaction hash (0x + 64 hex).');
        const txChain = Number(url.searchParams.get('txChain') || ROBINHOOD);
        if (tx) chainOf(txChain);
        const tk = String(url.searchParams.get('tokens') || '').split(/[\s,]+/).filter(Boolean);
        if (tk.length > 60) throw new E(400, 'bad_request', 'At most 60 token addresses in tokens.');
        const tokens = [...new Set(tk.map((a) => checkAddress(a, 'token address')))];
        return edge(cx, 30, async () => ok(await scanAddress(cx, url.searchParams.get('address'), { tx: tx || null, txChain, tokens }), 30));
      }
      case '/api/recover': limit(cx, 'recover', 60, 60000); return edge(cx, 300, async () => ok(await apiRecover(cx, url), 300));
      case '/api/exposure': limit(cx, 'exposure', 60, 60000); return ok(await apiExposure(cx, url), 30);
      case '/api/token': limit(cx, 'token', 30, 60000); return edge(cx, 15, async () => ok(await apiToken(cx, url), 15));
      case '/api/feed': limit(cx, 'feed', 120, 60000); return edge(cx, 10, async () => ok(await apiFeed(cx, url), 10));
      case '/api/seed/latest': limit(cx, 'seed', 120, 60000); return ok(await apiSeedLatest(cx), 10);
      case '/api/seed': limit(cx, 'seed', 120, 60000); return ok(await apiSeedRange(cx, url), 10);
      case '/api/registry': limit(cx, 'registry', 120, 60000); return ok(await apiRegistry(cx, url), 10);
      case '/api/stats': limit(cx, 'gen', 300, 60000); return ok(await apiStats(cx), 30);
      case '/api/tg/setup': limit(cx, 'tgadmin', 20, 60000); return ok(await apiTgSetup(cx));
      case '/api/tg/preview': limit(cx, 'tgadmin', 20, 60000); return ok(await apiTgPreview(cx));
      case '/api/receipts/signer': { const s = signerOf(cx.env); return ok({ address: s ? s.address : null, scheme: 'EIP-191 personal_sign', issuer: ISSUER }); }
    }
    if (p.startsWith('/api/seed/')) { limit(cx, 'seed', 120, 60000); return ok(await apiSeedOne(cx, p.slice('/api/seed/'.length)), 300); }
    if (p.startsWith('/api/bind/')) { limit(cx, 'registry', 120, 60000); return ok(await apiBindLookup(cx, decodeURIComponent(p.slice('/api/bind/'.length)).trim()), 10); }
    if (p === '/api/bind' || p === '/api/pick') throw new E(405, 'method_not_allowed', 'Use POST for ' + p + '.');
  }
  if (m === 'POST') {
    switch (p) {
      case '/api/tg/hook': return apiTgHook(cx);
      case '/api/bind': return J(cx, await apiBind(cx, await readJson(cx.req, 40000)), 201);
      case '/api/pick': limit(cx, 'pick', 30, 60000); return ok(await apiPick(cx, await readJson(cx.req, 1100000)));
    }
  }
  throw new E(404, 'not_found', 'No such endpoint. See ' + SITE_URL + '/docs');
}

// lazy Q-Seed: any API request may make the pulse for the current hour (at most one try per minute per isolate)
let lastSeedTry = 0;
function maybePulse(cx) {
  if (!cx.env.DB || pulseHourDone === hourOf() || Date.now() - lastSeedTry < 60000) return;
  lastSeedTry = Date.now();
  const bg = { ...cx, sub: 0 };
  cx.ctx.waitUntil(ensurePulse(bg).catch((e) => console.log('pulse', String(e && e.message || e))));
}

const isPagesDev = (u) => /\.pages\.dev$/.test(u.hostname);
async function servePage(request, env, url, path) {
  const src = path ? new Request(new URL(path, url.origin), { headers: request.headers }) : request;
  const res = await env.ASSETS.fetch(src);
  if (!isPagesDev(url) && res.status !== 404) return res;
  const r = new Response(res.body, res);
  r.headers.set('x-robots-tag', 'noindex');
  // no-transform: stops the edge from injecting the Cloudflare analytics beacon (CSP would block it → console error)
  if (res.status === 404) r.headers.set('cache-control', 'no-store, no-transform');
  return r;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    const isApi = p.startsWith('/api/') || p === '/mcp' || p.startsWith('/mcp/');
    // pages on any other host (the Pages subdomain, www) go to the real domain once CANON_HOST is set; APIs answer on every host
    const canon = String(env.CANON_HOST || '').trim().toLowerCase();
    if (!isApi && canon && (request.method === 'GET' || request.method === 'HEAD') && url.hostname !== canon) return Response.redirect('https://' + canon + p + url.search, 301);
    if (!isApi) {
      if (!env.ASSETS) return new Response('SPYNX engine', { status: 200 });
      // deep links: /scan/<address> and /radar/<ca> are views of the terminal page
      if (/^\/(scan|radar)\/[^/]+\/?$/.test(p)) return servePage(request, env, url, env.DEEP_PAGE || '/app');
      return servePage(request, env, url, null);
    }
    const cx = { env, ctx, req: request, url, path: p + url.search, ip: clientIp(request), sub: 0 };
    let res;
    try { res = p === '/mcp' || p.startsWith('/mcp/') ? await mcp(cx) : await routeApi(cx); }
    catch (e) { res = errorResponse(cx, e); }
    if (p.startsWith('/api/') && !p.startsWith('/api/seed')) maybePulse(cx);
    if (p.startsWith('/api/')) maybeBuyAlert(cx);   // Telegram buy alerts: dormant until config.js has the CA
    return res;
  },
};
