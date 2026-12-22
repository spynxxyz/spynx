/* SPYNX core — config watcher, API client, formatters, UI kit (toast, dialog, copy, address chips, states), motion,
   nav, command palette (⌘K), keyboard shortcuts + help sheet, density toggle, notifications, sparklines. window.SX */
(() => {
  'use strict';
  const SX = window.SX = window.SX || {};
  const $ = SX.$ = (s, r = document) => r.querySelector(s);
  const $$ = SX.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = SX.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = SX.reduced = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const fine = SX.fine = !!(window.matchMedia && matchMedia('(pointer: fine)').matches);
  const bus = new EventTarget();
  SX.on = (type, fn) => { const h = (e) => fn(e.detail); bus.addEventListener(type, h); return () => bus.removeEventListener(type, h); };
  SX.emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
  SX.ready = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : fn());
  SX.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ADDR_RE = SX.ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
  SX.isAddr = (a) => ADDR_RE.test(String(a || '').trim());

  /* ───────── config (config.js is the only source of token + link data) ───────── */
  SX.cfg = () => window.SPYNX || {};
  /* links people share always point at the public domain, never at a preview host */
  SX.shareBase = () => (/^(127\.0\.0\.1|localhost)$|\.pages\.dev$/.test(location.hostname) ? (SX.cfg().website || 'https://spynx.xyz') : location.origin).replace(/\/$/, '');
  SX.ca = () => { const c = String(SX.cfg().contractAddress || '').trim(); return ADDR_RE.test(c) ? c : ''; };
  SX.tokHref = (ca) => (SX.ca() && String(ca || '').toLowerCase() === SX.ca().toLowerCase() ? '/app#token' : '/radar/' + ca);
  SX.buyUrl = () => { const l = (SX.cfg().links || {}).pons; if (/^https:\/\/ponsfamily\.com\//.test(String(l || ''))) return l; return SX.ca() ? 'https://ponsfamily.com/launchpad/' + SX.ca() : ''; };
  SX.linkOf = (k) => {
    if (k === 'buy' || k === 'pons') return SX.buyUrl();
    const v = String(((SX.cfg().links || {})[k]) || '').trim();
    return /^https:\/\//.test(v) ? v : '';
  };
  let cfgSig = JSON.stringify(SX.cfg()), cfgBusy = null;
  SX.refreshConfig = () => {
    if (cfgBusy) return cfgBusy;
    cfgBusy = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = '/config.js?t=' + Date.now(); s.async = true;
      let fin = false;
      const done = () => { if (fin) return; fin = true; s.remove(); cfgBusy = null; const sig = JSON.stringify(SX.cfg()); if (sig !== cfgSig) { cfgSig = sig; applyLinks(); SX.emit('config', SX.cfg()); } resolve(SX.cfg()); };
      s.onload = done; s.onerror = done; setTimeout(done, 6000);
      document.head.appendChild(s);
    });
    return cfgBusy;
  };
  setInterval(() => { if (document.visibilityState === 'visible') SX.refreshConfig(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') SX.refreshConfig(); });

  function applyLinks() {
    $$('[data-link]').forEach((a) => {
      const u = SX.linkOf(a.dataset.link);
      if (u) { a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.removeAttribute('aria-disabled'); }
      else { a.href = '#'; a.removeAttribute('target'); a.setAttribute('aria-disabled', 'true'); }
    });
    // tense follows the config: neutral wording until the CA exists, past tense once it does
    $$('[data-when-ca]').forEach((el) => {
      if (!el.dataset.pre) el.dataset.pre = el.textContent;
      el.textContent = SX.ca() ? el.dataset.whenCa : el.dataset.pre;
    });
  }
  SX.applyLinks = applyLinks;
  document.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-link]');
    if (!a || SX.linkOf(a.dataset.link)) return;
    e.preventDefault();
    await SX.refreshConfig();
    const u = SX.linkOf(a.dataset.link);
    if (u) { window.open(u, '_blank', 'noopener'); return; }
    SX.soon(a.dataset.link);
  });

  /* ───────── market data read in the browser (QA #1) ─────────
     DexScreener and GeckoTerminal rate-limit the engine's shared Cloudflare egress at times (HTTP 429 / 1015). When the
     engine says so (feed: volUnread, token: a "Market data:" error), the page asks DexScreener / GeckoTerminal itself (one token:
     every DexScreener pair summed; many tokens: GeckoTerminal's token totals, else DexScreener's main pools, labelled),
     from the visitor's own connection, and labels those numbers "read in your browser". Same 50× mcap plausibility guard. */
  const MK = new Map();
  const mnum = (v) => { const n = Number(v); return v == null || v === '' || !isFinite(n) ? null : n; };
  const plaus = (v, mcap) => (v == null || !isFinite(v) || v < 0) ? null : (mcap > 0 && v > mcap * 50 ? null : v);
  const tmo = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; };
  // a pool's short name, for "main pool (uniswap …26ba)"
  SX.poolName = (mp) => (mp && mp.pair ? (mp.dex || 'pool') + ' …' + String(mp.pair).slice(-4) : '');
  // what a volume / liquidity number covers: "all 22 pairs" | "its only pair" | "all pools" | "main pool (uniswap …26ba)"
  SX.scope = (o) => !o || !o.volScope ? '' : o.volScope === 'all pairs' ? (o.pairs === 1 ? 'its only pair' : 'all ' + o.pairs + ' pairs') : o.volScope === 'main pool' ? 'main pool' + (o.mainPool ? ' (' + (typeof o.mainPool === 'string' ? o.mainPool : SX.poolName(o.mainPool)) + ')' : '') : o.volScope;
  const pairRow = (p) => ({ priceUsd: mnum(p.priceUsd), change1hPct: mnum(p.priceChange && p.priceChange.h1), change24hPct: mnum(p.priceChange && p.priceChange.h24),
    mcapUsd: mnum(p.marketCap), fdvUsd: mnum(p.fdv), pool: { pair: String(p.pairAddress || '').toLowerCase() || null, dex: p.dexId || null, liquidityUsd: mnum(p.liquidity && p.liquidity.usd),
      vol24hUsd: mnum(p.volume && p.volume.h24), txns24h: p.txns && p.txns.h24 ? { buys: p.txns.h24.buys, sells: p.txns.h24.sells } : null, url: p.url || null } });
  const getJ = async (u) => { const r = await fetch(u, { headers: { accept: 'application/json' }, signal: tmo(5000) }); if (!r.ok) throw new Error(u.split('/')[2] + ' ' + r.status); return r.json(); };
  const gtTotals = async (list, out) => {
    const j = await getJ('https://api.geckoterminal.com/api/v2/networks/robinhood/tokens/multi/' + list.join(','));
    for (const t of (j && j.data) || []) {
      const at = (t && t.attributes) || {}, a = String(at.address || '').toLowerCase();
      if (!a) continue;
      out[a] = { src: 'geckoterminal', volScope: 'all pools', pairs: null, priceUsd: mnum(at.price_usd), liquidityUsd: mnum(at.total_reserve_in_usd), vol24hUsd: mnum(at.volume_usd && at.volume_usd.h24),
        change1hPct: null, change24hPct: null, mcapUsd: mnum(at.market_cap_usd), fdvUsd: mnum(at.fdv_usd), txns24h: null, mainPool: null, dex: null,
        url: 'https://www.geckoterminal.com/robinhood/tokens/' + a, pair: null };
    }
  };
  // one token: every Robinhood Chain pair (base or quote, each once) summed; price/change from the most liquid pair
  const dexAll = async (a, out) => {
    const j = await getJ('https://api.dexscreener.com/token-pairs/v1/robinhood/' + a);
    if (!Array.isArray(j)) throw new Error('dexscreener');
    const seen = new Set(); let n = 0, v = 0, l = 0, tb = 0, ts = 0, tx = false, best = null;
    for (const p of j) {
      if (!p || (p.chainId && p.chainId !== 'robinhood')) continue;
      const id = String(p.pairAddress || '').toLowerCase(), b = String((p.baseToken && p.baseToken.address) || '').toLowerCase(), q = String((p.quoteToken && p.quoteToken.address) || '').toLowerCase();
      if (!id || seen.has(id) || (b !== a && q !== a)) continue;
      seen.add(id); n++;
      v += mnum(p.volume && p.volume.h24) || 0; l += mnum(p.liquidity && p.liquidity.usd) || 0;
      const h = p.txns && p.txns.h24;
      if (h) { tx = true; const bu = mnum(h.buys) || 0, se = mnum(h.sells) || 0; if (b === a) { tb += bu; ts += se; } else { tb += se; ts += bu; } }
      if (b === a && (!best || (mnum(p.liquidity && p.liquidity.usd) || 0) > (mnum(best.liquidity && best.liquidity.usd) || 0))) best = p;
    }
    if (!n) return;
    const m = best ? pairRow(best) : { pool: null };
    out[a] = { src: 'dexscreener', volScope: 'all pairs', pairs: n, vol24hUsd: v, liquidityUsd: l, txns24h: tx ? { buys: tb, sells: ts } : null,
      priceUsd: m.priceUsd != null ? m.priceUsd : null, change1hPct: m.change1hPct != null ? m.change1hPct : null, change24hPct: m.change24hPct != null ? m.change24hPct : null,
      mcapUsd: m.mcapUsd || null, fdvUsd: m.fdvUsd || null, mainPool: m.pool, pair: m.pool && m.pool.pair, dex: m.pool && m.pool.dex, url: m.pool && m.pool.url };
  };
  // many tokens, DexScreener's batch: one pair per token, so its numbers are the main pool only (labelled)
  const dexMain = async (list, out) => {
    const j = await getJ('https://api.dexscreener.com/tokens/v1/robinhood/' + list.join(','));
    if (!Array.isArray(j)) throw new Error('dexscreener');
    for (const p of j) {
      const a = p && p.baseToken && String(p.baseToken.address || '').toLowerCase();
      if (!a || out[a]) continue;
      const m = pairRow(p);
      out[a] = { src: 'dexscreener', volScope: 'main pool', pairs: null, vol24hUsd: m.pool.vol24hUsd, liquidityUsd: m.pool.liquidityUsd, txns24h: m.pool.txns24h,
        priceUsd: m.priceUsd, change1hPct: m.change1hPct, change24hPct: m.change24hPct, mcapUsd: m.mcapUsd, fdvUsd: m.fdvUsd, mainPool: m.pool, pair: m.pool.pair, dex: m.pool.dex, url: m.pool.url };
    }
  };
  SX.mkt = async (cas) => {
    const list = [...new Set((cas || []).filter((a) => /^0x[0-9a-fA-F]{40}$/.test(a)).map((a) => a.toLowerCase()))].slice(0, 30);
    if (!list.length) return {};
    const k = list.join(','), hit = MK.get(k);
    if (hit && Date.now() - hit.t < 30000) return hit.v;
    const out = {};
    // one token: DexScreener all pairs, else GeckoTerminal's token total; many: GeckoTerminal's token totals, else DexScreener main pools
    const steps = list.length === 1 ? [() => dexAll(list[0], out), () => gtTotals(list, out)] : [() => gtTotals(list, out), () => dexMain(list.filter((a) => !out[a]), out)];
    for (const st of steps) { try { await st(); } catch (e) {} if (list.every((a) => out[a])) break; }
    MK.set(k, { t: Date.now(), v: out });
    return out;
  };
  async function fillMkt(path, d) {
    if (!d || typeof d !== 'object') return;
    if (/^\/api\/feed\b/.test(path) && d.volUnread && Array.isArray(d.items)) {
      const miss = d.items.filter((x) => x && x.ca && x.volUsd == null);
      const m = {};
      for (let i = 0; i < miss.length && i < 90; i += 30) Object.assign(m, await SX.mkt(miss.slice(i, i + 30).map((x) => x.ca)));
      let n = 0;
      for (const x of miss) {
        const q = m[String(x.ca).toLowerCase()];
        if (!q) continue;
        x.volUsd = plaus(q.vol24hUsd, x.mcapUsd != null ? x.mcapUsd : q.mcapUsd);
        x.volScope = x.volUsd != null ? q.volScope : null; x.pairs = q.pairs; x.liqUsd = q.liquidityUsd; x.mainPool = q.mainPool ? SX.poolName(q.mainPool) : null;
        if (x.volUsd != null) { x.volSource = q.src + ' h24 · ' + SX.scope(x) + ', read in your browser'; n++; }
        if (x.change24hPct == null) x.change24hPct = q.change24hPct;
      }
      if (n) {
        d.volUnread = false;
        if (/[?&]sort=volume/.test(path)) d.items.sort((a, b) => (b.volUsd != null ? b.volUsd : -1) - (a.volUsd != null ? a.volUsd : -1));
      }
      return;
    }
    // token: also when the engine's copy is over 5 min old (its egress rate-limited for a while): one fresh all-pairs read from this browser
    const mkErr = Array.isArray(d.errors) && d.errors.some((e) => /^Market data:/.test(e)), mkOld = d.market && d.market.ageSec > 300;
    if (/^\/api\/token\b/.test(path) && d.market && d.ca && (mkErr || mkOld)) {
      const q = (await SX.mkt([d.ca]))[String(d.ca).toLowerCase()];
      if (!q || (mkOld && !mkErr && q.volScope === 'main pool')) return;
      const m = d.market;
      const src = q.src + ' (read in your browser)';
      m.sources = m.sources || {};
      if (m.priceUsd == null && q.priceUsd != null) { m.priceUsd = q.priceUsd; m.sources.price = src; }
      if (m.mcapUsd == null && (q.mcapUsd || q.fdvUsd)) { m.mcapUsd = q.mcapUsd || q.fdvUsd; m.sources.mcap = src; }
      m.vol24hUsd = plaus(q.vol24hUsd, m.mcapUsd != null ? m.mcapUsd : q.mcapUsd);
      m.sources.vol24h = m.vol24hUsd != null ? src : null;
      m.liquidityUsd = m.liqUsd = q.liquidityUsd; m.sources.liquidity = q.liquidityUsd != null ? src : null;
      m.volScope = q.volScope; m.pairs = q.pairs; m.mainPool = q.mainPool ? Object.assign({ name: SX.poolName(q.mainPool) }, q.mainPool) : null;
      m.change1hPct = q.change1hPct; m.change24hPct = q.change24hPct; m.txns24h = q.txns24h;
      m.pair = q.pair; m.dex = q.dex; m.dexUrl = q.url;
      d.errors = d.errors.filter((e) => !/^Market data:/.test(e));
      d.partial = d.errors.length > 0;
      m.ageSec = 0; m.readBy = mkErr ? 'rate-limited' : 'stale';
      d.notes = (d.notes || []).concat('Market numbers were read in your browser from ' + (q.src === 'geckoterminal' ? 'GeckoTerminal' : 'DexScreener') + (mkErr ? ' (the engine was rate-limited)' : ' (the engine\'s copy was over 5 minutes old)') + '; they are not part of the signed engine response.');
      if (m.liquidityUsd != null && m.liquidityUsd < 5000 && !(d.flags || []).some((f) => f.code === 'thin_liquidity'))
        (d.flags = d.flags || []).push({ code: 'thin_liquidity', level: 'warn', text: 'Liquidity is under $5,000 (' + (q.src === 'geckoterminal' ? 'GeckoTerminal' : 'DexScreener') + ', ' + SX.scope(m) + ', read in your browser).' });
    }
  }

  /* ───────── engine API (same origin) ───────── */
  const cache = new Map(), inflight = new Map();
  SX.example = false;
  SX.api = async (path, opt = {}) => {
    const method = (opt.method || 'GET').toUpperCase();
    const key = method === 'GET' ? path : null;
    const ttl = opt.ttl == null ? 0 : opt.ttl;
    if (key && ttl) {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.t < ttl) return hit.v;
      if (inflight.has(key)) return inflight.get(key);
    }
    // GET: one quiet retry after a network error or a 500/502/503/504 (a busy upstream usually answers the second time)
    const once = async (left) => {
      try { return await attempt(); }
      catch (e) {
        if (left > 0 && method === 'GET' && !(opt.signal && opt.signal.aborted) && (e.status === 0 || [500, 502, 503, 504].includes(e.status))) {
          await new Promise((res) => setTimeout(res, 1200));
          return once(left - 1);
        }
        throw e;
      }
    };
    const attempt = async () => {
      const init = { method, credentials: 'same-origin', headers: { accept: 'application/json' }, signal: opt.signal };
      if (opt.body !== undefined) { init.body = JSON.stringify(opt.body); init.headers['content-type'] = 'application/json'; }
      let r;
      try { r = await fetch(path, init); }
      catch (e) { if (e && e.name === 'AbortError') throw e; throw Object.assign(new Error('Network error. Check your connection and try again.'), { code: 'network', status: 0 }); }
      const ex = r.headers.get('x-sx-example') === '1';
      if (ex && !SX.example) { SX.example = true; SX.emit('example', true); }
      let data = null;
      const ct = r.headers.get('content-type') || '';
      if (ct.includes('json')) { try { data = await r.json(); } catch (e) { data = null; } }
      if (!r.ok || !data || (data.error && !opt.raw)) {
        const er = (data && data.error) || {};
        const msg = er.message || (r.status === 404 && !ct.includes('json') ? 'The SPYNX engine is not reachable yet.' : 'Request failed (' + r.status + ').');
        const err = new Error(typeof er === 'string' ? er : msg);
        err.code = er.code || (r.status === 429 ? 'rate_limited' : 'http_' + r.status); err.status = r.status; err.data = data;
        err.retryAfter = Number(r.headers.get('retry-after')) || (data && data.retryAfter) || 0;
        throw err;
      }
      if (ex && data && typeof data === 'object') { try { Object.defineProperty(data, '__example', { value: true }); } catch (e) {} }
      if (method === 'GET' && !opt.raw) { try { await fillMkt(path, data); } catch (e) {} }
      return opt.response ? { data, res: r } : data;
    };
    const run = once(opt.retry == null ? 1 : opt.retry);
    if (key && ttl) inflight.set(key, run);
    try { const v = await run; if (key && ttl) cache.set(key, { t: Date.now(), v }); return v; }
    finally { if (key) inflight.delete(key); }
  };
  SX.isExample = (d) => !!(d && d.__example);

  /* ───────── formatters ───────── */
  const nf = (d) => new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const F = SX.fmt = {
    int: (v) => (v == null || isNaN(v) ? '—' : Math.round(v).toLocaleString('en-US')),
    num: (v, d = 2) => (v == null || isNaN(v) ? '—' : nf(d).format(v)),
    usd(v, opt = {}) {
      if (v == null || isNaN(v)) return '—';
      const a = Math.abs(v), s = v < 0 ? '-' : '';
      if (a === 0) return '$0';
      if (a >= 1e9) return s + '$' + nf(2).format(a / 1e9) + 'B';
      if (a >= 1e6) return s + '$' + nf(2).format(a / 1e6) + 'M';
      if (a >= 1e4 && opt.compact !== false) return s + '$' + nf(1).format(a / 1e3) + 'K';
      if (a >= 1) return s + '$' + nf(2).format(a);
      if (a >= 0.01) return s + '$' + a.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00');
      const z = -Math.floor(Math.log10(a)) - 1;
      if (z >= 4) { const sig = (a * Math.pow(10, z + 4)).toFixed(0); return s + '$0.0' + toSub(z) + sig.replace(/0+$/, ''); }
      return s + '$' + a.toFixed(Math.min(10, z + 4)).replace(/0+$/, '');
    },
    compact(v) {
      if (v == null || isNaN(v)) return '—';
      const a = Math.abs(v);
      if (a >= 1e12) return (v / 1e12).toFixed(1).replace(/\.0$/, '') + 'T';
      if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1).replace(/\.0$/, '') + 'B';
      if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
      if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
      if (a >= 1) return String(Math.round(v * 10) / 10);
      if (a === 0) return '0';
      return String(+v.toPrecision(2));
    },
    eth(v, d) {
      if (v == null || isNaN(v)) return '—';
      const a = Math.abs(v);
      if (a === 0) return '0 ETH';
      const dd = d != null ? d : a >= 100 ? 1 : a >= 1 ? 3 : a >= 0.001 ? 4 : 6;
      return (a < 1e-6 ? '<0.000001' : nf(dd).format(v).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')) + ' ETH';
    },
    gwei(wei) { if (wei == null) return '—'; const g = Number(wei) / 1e9; return (g >= 10 ? g.toFixed(1) : g >= 1 ? g.toFixed(2) : g >= 0.01 ? g.toFixed(3) : g.toFixed(4)) + ' gwei'; },
    pct: (v, d = 1) => (v == null || isNaN(v) ? '—' : (v > 0 ? '+' : '') + v.toFixed(d) + '%'),
    pctU: (v, d = 1) => (v == null || isNaN(v) ? '—' : v.toFixed(d) + '%'),
    bps: (v) => (v == null || isNaN(v) ? '—' : (v / 100).toFixed(v % 100 ? 2 : 0) + '%'),
    ago(t) {
      if (!t) return '—';
      const s = Math.max(1, Math.round(Date.now() / 1000 - t));
      if (s < 60) return s + 's'; if (s < 3600) return Math.floor(s / 60) + 'm'; if (s < 86400) return Math.floor(s / 3600) + 'h ' + Math.floor(s % 3600 / 60) + 'm'; return Math.floor(s / 86400) + 'd';
    },
    agoL(t) { const a = F.ago(t); return a === '—' ? a : a + ' ago'; },
    utc(t, sec = true) { if (!t) return '—'; const d = new Date(t * 1000); const p = (n) => String(n).padStart(2, '0'); return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + (sec ? ':' + p(d.getUTCSeconds()) : '') + ' UTC'; },
    date(t) { if (!t) return '—'; const d = new Date(t * 1000); return isNaN(d) ? '—' : d.toISOString().slice(0, 10); },
    iso(t) { if (!t) return '—'; const d = new Date(t * 1000); return isNaN(d) ? '—' : d.toISOString().replace('.000Z', 'Z').replace('T', ' ').replace('Z', ' UTC'); },
    short: (a, n = 4) => (a && a.length > 12 ? a.slice(0, 2 + n) + '…' + a.slice(-n) : a || '—'),
    tok(v) { if (v == null || isNaN(v)) return '—'; return Math.abs(v) >= 1e5 ? F.compact(v) : Math.abs(v) >= 1 ? nf(2).format(v).replace(/\.00$/, '') : String(+Number(v).toPrecision(3)); },
    countdown(sec) { sec = Math.max(0, Math.ceil(sec)); const m = Math.floor(sec / 60), s = sec % 60; return m ? m + 'm ' + String(s).padStart(2, '0') + 's' : s + 's'; },
  };
  function toSub(n) { return String(n).split('').map((c) => '₀₁₂₃₄₅₆₇₈₉'[+c]).join(''); }

  /* ───────── icons (inline stroke) ───────── */
  const IC = {
    x: '<path d="M5 5l14 14M19 5L5 19"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16"/>',
    radar: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l6-6"/>',
    feed: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    bind: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    seed: '<circle cx="12" cy="12" r="2.5"/><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5L16 9.5"/>',
    star: '<path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>',
    wallet: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M16 12.5h2M3 9h18"/>',
    bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l2 2M15 8l2 2"/>',
    doc: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    map: '<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>',
    home: '<path d="M4 11l8-7 8 7v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
    term: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
    rows: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    kb: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.7-4.4L4 8M4 4v4h4M4 13a8 8 0 0 0 14.7 4.4L20 16M20 20v-4h-4"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    unlock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 7.6-1.7"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    logout: '<path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
    chart: '<path d="M4 19h16M6 15l4-5 3 3 5-7"/>',
  };
  SX.icon = (n, cls) => '<svg class="' + (cls || '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC[n] || '') + '</svg>';

  /* ───────── UI: toast, dialog, coming soon, copy ───────── */
  let toastT = null;
  SX.toast = (msg, ms = 2800) => {
    let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false; t.style.animation = 'none'; void t.offsetWidth; t.style.animation = '';
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
  };
  SX.dialog = ({ title, body, wide, onClose }) => {
    const d = document.createElement('div');
    d.className = 'dlg'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', title || 'Dialog');
    d.innerHTML = '<div class="dlg__bg" data-x></div><div class="dlg__box"' + (wide ? ' style="width:min(' + wide + 'px,100%)"' : '') + '><div class="dlg__hd"><h3>' + esc(title || '') + '</h3><button class="dlg__x" data-x aria-label="Close">' + SX.icon('x') + '</button></div><div class="dlg__bd"></div></div>';
    const bd = $('.dlg__bd', d); if (typeof body === 'string') bd.innerHTML = body; else if (body) bd.appendChild(body);
    const prev = document.activeElement;
    const close = () => { if (!d.isConnected) return; d.remove(); document.removeEventListener('keydown', onKey, true); if (prev && prev.focus) prev.focus(); if (onClose) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    d.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(d);
    setTimeout(() => { const f = $('.dlg__box input, .dlg__box button:not([data-x]), .dlg__box [data-x]', d); if (f) f.focus({ preventScroll: true }); }, 30);
    d.close = close; d.body = bd;
    return d;
  };
  SX.soon = (what) => {
    const names = { x: 'X account', telegram: 'Telegram', github: 'GitHub', buy: 'Buy link', pons: 'Buy link' };
    const n = names[what] || 'This link';
    const txt = what === 'buy' || what === 'pons' ? 'The buy link opens once the $SPYNX contract is live. The contract address appears at the top of the home page, and this page picks it up on its own.'
      : what === 'github' ? 'The source code goes public on the official GitHub. The link is added here the moment it is live; this page checks for it on its own.'
        : 'The official ' + esc(n) + ' link is added here the moment it is live. This page checks for it on its own.';
    SX.dialog({ title: n, body: '<div class="soon"><img src="/assets/img/mark.svg?v=3c3b6c1196" width="44" height="44" alt=""><div class="soon__big qtext">COMING SOON</div></div><p class="note" style="margin:14px 0 0;text-align:center">' + txt + '</p>' });
  };
  SX.copyText = async (text) => {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
      document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (x) {} ta.remove(); return ok;
    }
  };
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    let v = b.dataset.copy;
    if (v && v[0] === '#') { const el = $(v); v = el ? (el.dataset.value || el.value || el.innerText) : ''; }
    v = String(v || '').replace(/ /g, ' ').trim();
    if (!v) return;
    const ok = await SX.copyText(v);
    const lab = $('.copy__t', b);
    if (lab) { const old = b.dataset.label || lab.textContent; b.dataset.label = old; lab.textContent = ok ? 'COPIED' : 'COPY FAILED'; clearTimeout(b._t); b._t = setTimeout(() => { lab.textContent = old; b.classList.remove('is-done'); }, 1600); }
    else { SX.toast(ok ? 'Copied ' + (v.length > 46 ? v.slice(0, 20) + '…' + v.slice(-8) : v) : 'Copy failed'); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('is-done'), 1400); }
    b.classList.toggle('is-done', ok);
  });

  /* address chip: short text (or full), copy, explorer link */
  SX.explorer = (kind, v, chain) => {
    const base = (SX.CHAINS && SX.CHAINS[chain || 'robinhood'] && SX.CHAINS[chain || 'robinhood'].explorer) || 'https://robinhoodchain.blockscout.com';
    return base + '/' + (kind === 'tx' ? 'tx' : kind === 'block' ? 'block' : kind === 'token' ? 'token' : 'address') + '/' + v;
  };
  SX.addr = (a, o = {}) => {
    if (!a) return '<span class="muted">—</span>';
    const kind = o.kind || 'address';
    const t = o.full ? a : SX.fmt.short(a, o.n || 4);
    const inner = o.href ? '<a class="addr__t" href="' + esc(o.href) + '">' + esc(t) + '</a>' : '<span class="addr__t" title="' + esc(a) + '">' + esc(t) + '</span>';
    return '<span class="addr">' + (o.label ? '<span class="muted" style="margin-right:6px">' + esc(o.label) + '</span>' : '') + inner +
      '<button class="cp" type="button" data-copy="' + esc(a) + '" aria-label="Copy ' + esc(kind) + '">' + SX.icon('copy') + '</button>' +
      (o.noX ? '' : '<a class="xp" href="' + esc(SX.explorer(kind, a, o.chain)) + '" target="_blank" rel="noopener" aria-label="Open in explorer">' + SX.icon('ext') + '</a>') + '</span>';
  };

  /* token artwork: small thumbnails through wsrv.nl (open-source image cache + resizer): a 7,000 px IPFS original arrives as a
     ~1–2 KB WebP of the size shown, and the creator's image host never sees the visitor (wsrv fetches it). IPFS art is read
     through the filebase gateway, then pinata; when both fail wsrv answers with our neutral placeholder (no broken image,
     no console error). If wsrv itself is unreachable the img error handler below shows initials. */
  const GW = 'https://ipfs.filebase.io/ipfs/', GW2 = 'https://gateway.pinata.cloud/ipfs/';
  const thumb = (src, px, def) => 'https://wsrv.nl/?' + new URLSearchParams(Object.assign({ url: src, w: String(px), h: String(px), fit: 'cover', output: 'webp', q: '80', maxage: '7d' }, def ? { default: def } : {})).toString();
  const cidOf = (u) => { const m = String(u || '').match(/(?:ipfs:\/\/|\/ipfs\/)([A-Za-z0-9]{46,})/); return m ? m[1] : null; };
  SX.art = (url, sym, size = 24) => {
    const ph = '<span class="tok__ph" style="width:' + size + 'px;height:' + size + 'px">' + esc(String(sym || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2) || '?') + '</span>';
    const cid = cidOf(url);
    if (!cid && !/^https:\/\/[^\s"'<>]+$/i.test(String(url || ''))) return ph;
    const px = Math.min(160, Math.round(size * Math.max(1, Math.min(2, window.devicePixelRatio || 1))));
    const fall = location.origin + '/assets/img/tok-ph.svg?v=dd07dcd1bd';
    const src = cid ? thumb(GW + cid, px, thumb(GW2 + cid, px, fall)) : thumb(url, px, fall);
    return '<img class="tok__img" src="' + esc(src) + '" data-sym="' + esc(String(sym || '?').slice(0, 2)) + '" alt="" width="' + size + '" height="' + size + '" loading="lazy" decoding="async" referrerpolicy="no-referrer">';
  };
  document.addEventListener('error', (e) => {
    const im = e.target;
    if (!im || im.tagName !== 'IMG' || !im.classList.contains('tok__img')) return;
    const sp = document.createElement('span'); sp.className = 'tok__ph'; sp.style.width = im.width + 'px'; sp.style.height = im.height + 'px'; sp.textContent = (im.dataset.sym || '?').replace(/[^A-Za-z0-9]/g, '') || '?';
    im.replaceWith(sp);
  }, true);

  /* ───────── states: skeleton, empty, error with retry + countdown ───────── */
  SX.skel = (rows = 5, cols = [28, 140, 70, 60, 60]) => '<div class="skel">' + Array.from({ length: rows }, () => '<div class="sk-row">' + cols.map((w) => '<div class="sk" style="width:' + w + 'px;height:10px"></div>').join('') + '</div>').join('') + '</div>';
  SX.empty = (title, sub, icon = 'search') => '<div class="state"><div class="state__ic">' + SX.icon(icon) + '</div><b>' + esc(title) + '</b>' + (sub ? '<span>' + sub + '</span>' : '') + '</div>';
  SX.fail = (el, err, retry) => {
    if (!el) return;
    const rl = err && (err.status === 429 || err.code === 'rate_limited');
    const wait = rl ? Math.max(5, Math.min(120, err.retryAfter || 30)) : 0;
    const title = rl ? 'Data source is busy' : err && err.status === 0 ? 'You look offline' : 'Could not load this';
    const msg = rl ? 'Too many requests right now. SPYNX retries on its own.' : esc((err && err.message) || 'Something went wrong.');
    el.innerHTML = '<div class="state ' + (rl ? 'state--rl' : 'state--err') + '"><div class="state__ic">' + SX.icon(rl ? 'clock' : 'alert') + '</div><b>' + title + '</b><span>' + msg + '</span>' +
      (retry ? '<button class="btn btn--sm" type="button" data-retry>' + SX.icon('refresh') + '<span data-rt>' + (wait ? 'Retry in ' + SX.fmt.countdown(wait) : 'Try again') + '</span></button>' : '') + '</div>';
    if (!retry) return;
    const btn = $('[data-retry]', el), rt = $('[data-rt]', el);
    let left = wait, iv = null;
    const go = () => { clearInterval(iv); retry(); };
    btn.addEventListener('click', go);
    if (wait) iv = setInterval(() => { if (!btn.isConnected) { clearInterval(iv); return; } left--; if (left <= 0) go(); else rt.textContent = 'Retry in ' + SX.fmt.countdown(left); }, 1000);
  };

  /* ───────── sparkline (SVG path, no library) ───────── */
  SX.spark = (vals, o = {}) => {
    const v = (vals || []).filter((x) => x != null && !isNaN(x));
    const w = o.w || 120, h = o.h || 28;
    if (v.length < 2) return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><path d="M0 ' + (h - 1) + 'H' + w + '" stroke="#242B3A" stroke-width="1" fill="none"/></svg>';
    const mn = Math.min(...v), mx = Math.max(...v), rg = mx - mn || 1;
    const pts = v.map((y, i) => [i / (v.length - 1) * w, h - 2 - (y - mn) / rg * (h - 4)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const col = o.color || (v[v.length - 1] >= v[0] ? '#22D39A' : '#FF4D6A');
    const id = 'g' + Math.random().toString(36).slice(2, 8);
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + col + '" stop-opacity=".22"/><stop offset="1" stop-color="' + col + '" stop-opacity="0"/></linearGradient></defs><path d="' + d + 'L' + w + ' ' + h + 'L0 ' + h + 'Z" fill="url(#' + id + ')"/><path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="1.4"/></svg>';
  };

  /* ───────── motion ───────── */
  SX.gsap = () => (window.gsap && !reduced ? window.gsap : null);
  SX.roll = (el, v, f = F.int, dur = 0.9) => {
    if (!el) return;
    if (v == null || isNaN(v)) { el.textContent = f(v); el._v = null; return; }
    const g = SX.gsap();
    const from = el._v != null ? el._v : null;
    el._v = v;
    if (!g || from == null || from === v || document.visibilityState !== 'visible') { el.textContent = f(v); return; }
    if (el._tw) el._tw.kill();
    const o = { n: from };
    el._tw = g.to(o, { n: v, duration: dur, ease: 'power3.out', onUpdate: () => { el.textContent = f(o.n); } });
  };
  SX.motion = () => {
    const g = window.gsap, ST = window.ScrollTrigger;
    window.__sxMotionReady = true;
    if (!g || !ST || reduced) { document.documentElement.classList.remove('js-motion'); return; }
    g.registerPlugin(ST);
    ST.batch('.rv', { start: 'top 90%', once: true, onEnter: (els) => g.to(els, { opacity: 1, y: 0, duration: .9, ease: 'power3.out', stagger: .06, overwrite: true }) });
  };
  function magnetic() {
    if (!fine || reduced) return;
    $$('[data-magnetic]').forEach((b) => {
      if (b._mg) return; b._mg = true;
      b.addEventListener('mousemove', (e) => { const r = b.getBoundingClientRect(); const x = (e.clientX - r.left - r.width / 2) * .18, y = (e.clientY - r.top - r.height / 2) * .28; b.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)'; });
      b.addEventListener('mouseleave', () => { b.style.transform = ''; });
    });
  }
  SX.magnetic = magnetic;
  function crosshair() {
    if (!fine || reduced) return;
    const x = document.createElement('div'); x.className = 'xh'; x.setAttribute('aria-hidden', 'true'); document.body.appendChild(x);
    let mx = -100, my = -100, raf = 0;
    const paint = () => { raf = 0; x.style.transform = 'translate3d(' + mx + 'px,' + my + 'px,0)'; };
    addEventListener('mousemove', (e) => { mx = e.clientX; my = e.clientY; if (!raf) raf = requestAnimationFrame(paint); x.classList.add('is-on'); const hot = e.target.closest && e.target.closest('a,button,[role=button],input,textarea,select,label,.tbl tr.is-click'); x.classList.toggle('is-hot', !!hot); x.style.opacity = hot && hot.matches('input,textarea') ? '0' : ''; }, { passive: true });
    document.addEventListener('mouseleave', () => x.classList.remove('is-on'));
  }

  /* ───────── density (comfortable / compact) ───────── */
  SX.density = () => (document.body.classList.contains('is-compact') ? 'compact' : 'comfortable');
  SX.setDensity = (d) => {
    document.body.classList.toggle('is-compact', d === 'compact');
    try { localStorage.setItem('sx:density', d); } catch (e) {}
    $$('[data-density]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.density === d)));
    SX.emit('density', d);
  };

  /* ───────── notifications (only while this tab is open) ───────── */
  SX.notifyPerm = () => ('Notification' in window ? Notification.permission : 'unsupported');
  SX.askNotify = async () => { if (!('Notification' in window)) return 'unsupported'; if (Notification.permission === 'default') { try { return await Notification.requestPermission(); } catch (e) { return 'denied'; } } return Notification.permission; };
  SX.notify = (title, body, url) => {
    if (SX.notifyPerm() !== 'granted') { SX.toast(title + ' · ' + body, 5000); return; }
    try { const n = new Notification(title, { body, icon: '/icon-192.png', tag: title + body }); if (url) n.onclick = () => { focus(); location.href = url; }; } catch (e) { SX.toast(title + ' · ' + body, 5000); }
  };

  /* ───────── routing helpers: anything pasted → Scan or Radar ───────── */
  SX.extractAddr = (s) => { const m = String(s || '').match(/0x[0-9a-fA-F]{40}/); return m ? m[0] : ''; };
  SX.route = async (raw, prefer) => {
    const a = SX.extractAddr(raw);
    if (!a) return false;
    let kind = prefer;
    if (!kind) {
      if (/launchpad|dexscreener|geckoterminal|\/token\//i.test(raw)) kind = 'radar';
      else { try { kind = (await SX.chain.isContract('robinhood', a)) ? 'radar' : 'scan'; } catch (e) { kind = 'scan'; } }
    }
    const url = '/' + kind + '/' + a;
    if (window.SXApp && location.pathname.replace(/\/+$/, '') !== '' && /^\/(app|scan|radar)/.test(location.pathname)) { history.pushState({}, '', url); window.SXApp.fromPath(); }
    else location.href = url;
    return true;
  };

  /* ───────── command palette ───────── */
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const CMDS = [
    { t: 'Open the terminal', k: 'G T', i: 'term', go: '/app' },
    { t: 'My wallet overview · Q-Grade', k: 'G O', i: 'grid', go: '/app#overview' },
    { t: 'Launch Feed', k: 'G F', i: 'feed', go: '/app#feed' },
    { t: 'Q-Scan a wallet', k: 'G S', i: 'scan', go: '/app#scan' },
    { t: 'Token Radar', k: 'G R', i: 'radar', go: '/app#radar' },
    { t: 'Watchlist & alerts', k: 'G W', i: 'star', go: '/app#watch' },
    { t: 'Q-Bind a post-quantum key', k: 'G B', i: 'bind', go: '/app#bind' },
    { t: 'Q-Seed & Fair Pick', k: 'G Q', i: 'seed', go: '/app#seed' },
    { t: 'Verify every claim', k: 'G V', i: 'shield', go: '/verify' },
    { t: 'Q-Bind registry', k: '', i: 'key', go: '/registry' },
    { t: 'API & MCP docs', k: 'G D', i: 'doc', go: '/docs' },
    { t: 'Roadmap', k: '', i: 'map', go: '/roadmap' },
    { t: '$SPYNX token', k: '', i: 'chart', go: '/token' },
    { t: 'Home', k: 'G H', i: 'home', go: '/' },
    { t: 'Toggle density (comfortable / compact)', k: 'D', i: 'rows', fn: () => SX.setDensity(SX.density() === 'compact' ? 'comfortable' : 'compact') },
    { t: 'Keyboard shortcuts', k: '?', i: 'kb', fn: () => SX.help() },
  ];
  let pal = null;
  SX.palette = (seed) => {
    if (pal) { pal.close(); }
    const d = document.createElement('div');
    d.className = 'cmdk'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', 'Command palette');
    d.innerHTML = '<div class="cmdk__bg" data-x></div><div class="cmdk__box"><label class="cmdk__in">' + SX.icon('search') + '<input type="text" spellcheck="false" autocomplete="off" placeholder="Paste a wallet, a token CA or a Pons link, or type a command"><kbd>ESC</kbd></label><div class="cmdk__list" role="listbox"></div><div class="cmdk__ft"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>?</kbd> shortcuts</span></div></div>';
    document.body.appendChild(d);
    const inp = $('input', d), list = $('.cmdk__list', d);
    let items = [], on = 0;
    const prev = document.activeElement;
    // what a pasted address is: a Pons/DEX link is a token; otherwise one eth_getCode tells token (contract) from wallet
    const kindOf = {}, asked = new Set();
    const LINKY = /launchpad|dexscreener|geckoterminal|\/token\/|\/radar\//i;
    const close = () => { d.remove(); pal = null; document.removeEventListener('keydown', key, true); if (prev && prev.focus) prev.focus({ preventScroll: true }); };
    const render = () => {
      const q = inp.value.trim();
      const a = SX.extractAddr(q);
      items = [];
      if (a) {
        const k = LINKY.test(q) ? 'radar' : kindOf[a.toLowerCase()];
        if (!k && !asked.has(a.toLowerCase())) {
          asked.add(a.toLowerCase());
          SX.chain.isContract('robinhood', a).then((c) => { kindOf[a.toLowerCase()] = c ? 'radar' : 'scan'; if (pal && SX.extractAddr(inp.value) === a) render(); }).catch(() => {});
        }
        const scan = { t: 'Q-Scan ' + SX.fmt.short(a, 6), s: 'wallet exposure + Q-Grade', i: 'scan', fn: () => SX.route(a, 'scan'), g: 'Address' };
        const radar = { t: 'Token Radar ' + SX.fmt.short(a, 6), s: 'Pons truth panel + holders', i: 'radar', fn: () => SX.route(a, 'radar'), g: 'Address' };
        // Enter runs the first row: the detected tool, or "detect then open" while the chain read is still out
        if (k === 'radar') items.push(Object.assign(radar, { s: LINKY.test(q) ? 'token link · Pons truth panel + holders' : 'contract on Robinhood Chain · Pons truth panel + holders' }), scan);
        else if (k === 'scan') items.push(Object.assign(scan, { s: 'wallet (no contract code) · exposure + Q-Grade' }), radar);
        else items.push({ t: 'Open ' + SX.fmt.short(a, 6), s: 'checking the chain: token → Radar, wallet → Q-Scan', i: 'search', fn: () => SX.route(q), g: 'Address' }, scan, radar);
        items.push({ t: 'Open in Blockscout', s: 'explorer', i: 'ext', fn: () => window.open(SX.explorer('address', a), '_blank', 'noopener'), g: 'Address' });
      } else if (/^0x[0-9a-fA-F]{64}$/.test(q)) {
        items.push({ t: 'Open transaction in Blockscout', s: SX.fmt.short(q, 6), i: 'ext', fn: () => window.open(SX.explorer('tx', q), '_blank', 'noopener'), g: 'Transaction' });
      }
      const ql = q.toLowerCase();
      CMDS.filter((c) => !q || a || c.t.toLowerCase().includes(ql)).forEach((c) => items.push(Object.assign({ g: a ? 'Go to' : 'Commands' }, c)));
      if (!items.length) { list.innerHTML = '<div class="state" style="padding:28px"><span>No match. Paste a 0x address to scan it.</span></div>'; return; }
      on = Math.min(on, items.length - 1);
      let g = '';
      list.innerHTML = items.map((it, i) => (it.g !== g ? '<div class="cmdk__grp">' + esc(g = it.g) + '</div>' : '') + '<button class="cmdk__it' + (i === on ? ' is-on' : '') + '" data-i="' + i + '" role="option">' + SX.icon(it.i) + '<span>' + esc(it.t) + (it.s ? ' <small>· ' + esc(it.s) + '</small>' : '') + '</span>' + (it.k ? '<small>' + it.k.split(' ').map((k) => '<kbd>' + esc(k) + '</kbd>').join(' ') + '</small>' : '') + '</button>').join('');
    };
    const run = (it) => { if (!it) return; close(); if (it.fn) it.fn(); else if (it.go) go(it.go); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; $$('.cmdk__it', list).forEach((b, i) => b.classList.toggle('is-on', i === on)); const el = $$('.cmdk__it', list)[on]; if (el) el.scrollIntoView({ block: 'nearest' }); return; }
      if (e.key === 'Enter') { e.preventDefault(); run(items[on]); }
    };
    document.addEventListener('keydown', key, true);
    inp.addEventListener('input', () => { on = 0; render(); });
    list.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) run(items[+b.dataset.i]); });
    list.addEventListener('mousemove', (e) => { const b = e.target.closest('[data-i]'); if (b && +b.dataset.i !== on) { on = +b.dataset.i; $$('.cmdk__it', list).forEach((x, i) => x.classList.toggle('is-on', i === on)); } });
    d.addEventListener('click', (e) => { if (e.target.closest('[data-x]')) close(); });
    if (seed) inp.value = seed;
    render(); setTimeout(() => inp.focus(), 10);
    pal = { close };
  };
  function go(url) {
    const u = new URL(url, location.origin);
    if (window.SXApp && u.pathname === '/app' && /^\/(app|scan|radar)/.test(location.pathname)) { history.pushState({}, '', u.pathname + u.hash); window.SXApp.fromPath(); return; }
    location.href = url;
  }
  SX.go = go;
  SX.help = () => {
    const mk = isMac ? '⌘' : 'Ctrl';
    const rows = [['Command palette · paste any address', '<kbd>' + mk + '</kbd><kbd>K</kbd>'], ['Search', '<kbd>/</kbd>'], ['Go to Overview', '<kbd>G</kbd><kbd>O</kbd>'], ['Go to Feed', '<kbd>G</kbd><kbd>F</kbd>'], ['Go to Scan', '<kbd>G</kbd><kbd>S</kbd>'], ['Go to Radar', '<kbd>G</kbd><kbd>R</kbd>'], ['Go to Watchlist', '<kbd>G</kbd><kbd>W</kbd>'], ['Go to Bind', '<kbd>G</kbd><kbd>B</kbd>'], ['Go to Q-Seed', '<kbd>G</kbd><kbd>Q</kbd>'], ['Go to Verify', '<kbd>G</kbd><kbd>V</kbd>'], ['Go to Docs', '<kbd>G</kbd><kbd>D</kbd>'], ['Go to Terminal / Home', '<kbd>G</kbd><kbd>T</kbd> · <kbd>G</kbd><kbd>H</kbd>'], ['Toggle density', '<kbd>D</kbd>'], ['This sheet', '<kbd>?</kbd>'], ['Close anything', '<kbd>ESC</kbd>']];
    (SX.helpExtra || []).forEach((r) => rows.splice(rows.length - 2, 0, r));
    SX.dialog({ title: 'Keyboard shortcuts', body: '<div class="keys">' + rows.map((r) => '<span>' + r[0] + '</span><span>' + r[1] + '</span>').join('') + '</div><p class="note" style="margin-top:16px">Shortcuts pause while you type in a field.</p>' });
  };
  let gPend = 0;
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); SX.palette(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) {
      if (e.key === 'Escape' && !$('.dlg') && !$('.cmdk') && t.blur) { t.blur(); }
      return;
    }
    if ($('.dlg') || $('.cmdk')) return;
    const k = e.key.toLowerCase();
    if (k === '/') { e.preventDefault(); SX.palette(); return; }
    if (e.key === '?') { e.preventDefault(); SX.help(); return; }
    if (k === 'd' && !gPend) { SX.setDensity(SX.density() === 'compact' ? 'comfortable' : 'compact'); SX.toast('Density: ' + SX.density()); return; }
    if (k === 'g') { gPend = Date.now(); return; }
    if (gPend && Date.now() - gPend < 1200) {
      gPend = 0;
      const map = { o: '/app#overview', f: '/app#feed', s: '/app#scan', r: '/app#radar', w: '/app#watch', b: '/app#bind', q: '/app#seed', v: '/verify', d: '/docs', t: '/app', h: '/' };
      if (map[k]) { e.preventDefault(); go(map[k]); }
    }
  });

  /* ───────── nav, menu ───────── */
  function nav() {
    const p = location.pathname.replace(/\.html$/, '').replace(/\/+$/, '') || '/';
    const seg = p.split('/')[1] || '';
    const hash = location.hash.replace('#', '');
    const cur = seg === 'app' ? (['scan', 'radar', 'feed', 'bind'].includes(hash.split('/')[0]) ? hash.split('/')[0] : 'app') : seg === 'scan' || seg === 'radar' ? seg : seg === 'registry' ? 'verify' : seg;
    $$('[data-nav]').forEach((a) => a.classList.toggle('is-on', a.dataset.nav === cur));
    $$('[data-modkey]').forEach((k) => { k.textContent = isMac ? '⌘K' : 'Ctrl K'; });
    const burger = $('.burger'), menu = $('.menu');
    if (burger && menu && !burger._b) {
      burger._b = true;
      const set = (open) => { menu.hidden = !open; document.body.classList.toggle('menu-open', open); burger.setAttribute('aria-expanded', String(open)); burger.innerHTML = SX.icon(open ? 'x' : 'rows'); };
      burger.addEventListener('click', () => set(menu.hidden));
      menu.addEventListener('click', (e) => { if (e.target.closest('a:not([data-link])')) set(false); });
    }
  }
  SX.nav = nav;
  addEventListener('hashchange', nav);
  addEventListener('popstate', nav);

  SX.ready(() => {
    try { if (localStorage.getItem('sx:density') === 'compact') document.body.classList.add('is-compact'); } catch (e) {}
    $$('[data-ic]').forEach((el) => { if (!el.firstChild) el.innerHTML = SX.icon(el.dataset.ic); });
    applyLinks(); nav(); magnetic(); crosshair();
    $$('[data-cmdk]').forEach((b) => b.addEventListener('click', () => SX.palette()));
    $$('[data-ex]').forEach((el) => { el.hidden = !SX.example; });
    SX.on('example', () => $$('[data-ex]').forEach((el) => { el.hidden = false; }));
  });
})();
