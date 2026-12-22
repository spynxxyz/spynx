/* SPYNX chain — public RPC (publicnode → drpc → daybreak → official last) and Blockscout v2 clients for Robinhood Chain,
   Ethereum, Arbitrum and Base, all from the browser (Blockscout blocks servers, not browsers). Throttle: ≤3 in flight and
   ≤7/s per host, cache 90 s, 429 → error with retryAfter. Live head (block + gas) every 1.5 s while visible, ETH price every
   60 s, and the ticker strip. window.SX.chain */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt;
  const CHAINS = SX.CHAINS = {
    robinhood: { key: 'robinhood', id: 4663, name: 'Robinhood Chain', short: 'RH', rpc: ['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://robinhood.daybreak-rpc.network', 'https://rpc.mainnet.chain.robinhood.com'], bs: 'https://robinhoodchain.blockscout.com', explorer: 'https://robinhoodchain.blockscout.com' },
    ethereum: { key: 'ethereum', id: 1, name: 'Ethereum', short: 'ETH', rpc: ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org'], bs: 'https://eth.blockscout.com', explorer: 'https://eth.blockscout.com' },
    arbitrum: { key: 'arbitrum', id: 42161, name: 'Arbitrum One', short: 'ARB', rpc: ['https://arbitrum-one-rpc.publicnode.com', 'https://arbitrum.drpc.org'], bs: 'https://arbitrum.blockscout.com', explorer: 'https://arbitrum.blockscout.com' },
    base: { key: 'base', id: 8453, name: 'Base', short: 'BASE', rpc: ['https://base-rpc.publicnode.com', 'https://base.drpc.org'], bs: 'https://base.blockscout.com', explorer: 'https://base.blockscout.com' },
  };
  const C = SX.chain = { CHAINS };

  /* ───────── JSON-RPC with ordered fallback (one extra round after 0.9 s when every node said 429) ───────── */
  let rid = 1;
  async function post(url, body, ms) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
      if (r.status === 429) throw Object.assign(new Error('rate limited'), { status: 429 });
      if (!r.ok) throw Object.assign(new Error('rpc http ' + r.status), { status: r.status });
      return await r.json();
    } finally { clearTimeout(t); }
  }
  C.rpc = async (chain, method, params = []) => {
    const [r] = await C.batch(chain, [[method, params]]);
    if (r && r.error) throw Object.assign(new Error(r.error.message || 'rpc error'), { code: r.error.code });
    return r ? r.result : null;
  };
  // calls: [[method, params], …] → [{result}|{error}] in the same order
  C.batch = async (chain, calls) => {
    const c = CHAINS[chain] || CHAINS.robinhood;
    const body = calls.map(([m, p]) => ({ jsonrpc: '2.0', id: rid++, method: m, params: p || [] }));
    let last;
    for (let round = 0; round < 2; round++) {
      for (const url of c.rpc) {
        try {
          const res = await post(url, body.length === 1 ? body[0] : body, 9000);
          const arr = Array.isArray(res) ? res : [res];
          const by = new Map(arr.map((x) => [x.id, x]));
          const out = body.map((b) => by.get(b.id) || { error: { message: 'missing' } });
          if (out.every((x) => x.error && /limit|rate/i.test(x.error.message || ''))) throw Object.assign(new Error('rate limited'), { status: 429 });
          return out;
        } catch (e) { last = e; }
      }
      if (!last || last.status !== 429) break;
      await SX.sleep(900);
    }
    throw last || new Error('All public RPC nodes failed.');
  };
  C.isContract = async (chain, a) => {
    const code = await C.rpc(chain, 'eth_getCode', [a, 'latest']);
    if (!code || code === '0x') return false;
    return !/^0xef0100/i.test(code); // EIP-7702 delegated EOA = still a wallet
  };
  C.hexN = (h) => (h == null ? null : Number(BigInt(h)));
  C.wei = (h) => (h == null ? null : Number(BigInt(h)) / 1e18);

  /* ───────── Blockscout v2 (throttled, cached) ───────── */
  const q = new Map(); // host → {busy, stamps, waiters}
  const bsCache = new Map();
  function slot(host) {
    let s = q.get(host); if (!s) { s = { busy: 0, stamps: [], wait: [] }; q.set(host, s); }
    return new Promise((res) => {
      const tryGo = () => {
        const now = Date.now(); s.stamps = s.stamps.filter((t) => now - t < 1000);
        if (s.busy < 3 && s.stamps.length < 7) { s.busy++; s.stamps.push(now); res(() => { s.busy--; const n = s.wait.shift(); if (n) setTimeout(n, 0); }); }
        else { s.wait.push(tryGo); if (s.stamps.length >= 7) setTimeout(() => { const i = s.wait.indexOf(tryGo); if (i >= 0) { s.wait.splice(i, 1); tryGo(); } }, 1000 - (now - s.stamps[0]) + 5); }
      };
      tryGo();
    });
  }
  C.bs = async (chain, path, o = {}) => {
    const c = CHAINS[chain] || CHAINS.robinhood;
    const url = c.bs + '/api/v2' + path;
    const ttl = o.ttl == null ? 90000 : o.ttl;
    const hit = bsCache.get(url);
    if (hit && Date.now() - hit.t < ttl) return hit.v;
    const done = await slot(c.bs);
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), o.timeout || 15000);
      let r;
      try { r = await fetch(url, { headers: { accept: 'application/json' }, signal: ctl.signal }); }
      catch (e) { throw Object.assign(new Error(c.name + ' explorer did not answer in time.'), { status: 0, code: 'timeout' }); }
      finally { clearTimeout(t); }
      if (r.status === 429) throw Object.assign(new Error(c.name + ' explorer is rate-limiting.'), { status: 429, retryAfter: Number(r.headers.get('retry-after')) || 30 });
      if (r.status === 404) { const v = null; bsCache.set(url, { t: Date.now(), v }); return v; }
      if (!r.ok) throw Object.assign(new Error(c.name + ' explorer answered ' + r.status + '.'), { status: r.status });
      const v = await r.json();
      bsCache.set(url, { t: Date.now(), v });
      return v;
    } finally { done(); }
  };

  /* ───────── live head: block + gas (1.5 s), ETH price + chain stats (60 s) ───────── */
  const subs = new Set();
  let head = null, stats = null, hTimer = null, sTimer = null, hFail = 0;
  C.head = () => head;
  C.stats = () => stats;
  C.subscribe = (fn) => { subs.add(fn); if (head || stats) fn(head, stats); if (!hTimer) pollHead(); if (!sTimer) pollStats(); return () => subs.delete(fn); };
  const emit = () => subs.forEach((f) => { try { f(head, stats); } catch (e) { console.error(e); } });
  async function pollHead() {
    clearTimeout(hTimer);
    if (document.visibilityState === 'visible') {
      try {
        const [b, g] = await C.batch('robinhood', [['eth_blockNumber'], ['eth_gasPrice']]);
        const n = C.hexN(b.result);
        if (n) { head = { block: n, gasWei: g && g.result ? Number(BigInt(g.result)) : (head && head.gasWei), t: Date.now(), ok: true }; hFail = 0; }
      } catch (e) { hFail++; if (head) head.ok = false; }
      emit();
    }
    hTimer = setTimeout(pollHead, hFail ? Math.min(15000, 2000 * hFail) : 1500);
  }
  async function pollStats() {
    clearTimeout(sTimer);
    if (document.visibilityState === 'visible') {
      try { const s = await C.bs('robinhood', '/stats', { ttl: 50000 }); if (s) { stats = s; emit(); } } catch (e) {}
    }
    sTimer = setTimeout(pollStats, 60000);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && subs.size) { pollHead(); } });
  C.ethUsd = () => (stats && stats.coin_price ? Number(stats.coin_price) : null);

  /* ───────── ticker strip ───────── */
  let engineTick = null, tickHtml = '';
  function tickItems() {
    const out = [];
    const it = (k, v, cls = '', href = '') => out.push('<span class="tick__i">' + (href ? '<a href="' + esc(href) + '">' : '') + '<b>' + esc(k) + '</b><em class="' + cls + '">' + v + '</em>' + (href ? '</a>' : '') + '</span><i class="tick__sep"></i>');
    const e = engineTick || {};
    const tk = e.token;
    if (tk && tk.priceUsd != null) {
      const ch = tk.change24h;
      it('$SPYNX', esc(F.usd(tk.priceUsd)) + (ch != null ? ' <span class="' + (ch >= 0 ? 'up' : 'down') + '">' + (ch >= 0 ? '▲' : '▼') + Math.abs(ch).toFixed(1) + '%</span>' : ''), '', '/app#token');
      if (tk.marketCapUsd != null) it('MCAP', esc(F.usd(tk.marketCapUsd)), '', '/app#token');
    }
    if (e.newest) it('NEWEST LAUNCH', esc('$' + String(e.newest.symbol || '').slice(0, 14)) + ' <span class="dim">' + esc(F.ago(e.newest.createdAt)) + '</span>', '', SX.tokHref(e.newest.ca));
    if (e.launches1h != null) it('LAUNCHES 1H', esc(String(e.launches1h)), '', '/app#feed');
    if (e.pulse && e.pulse.n != null) it('Q-SEED', '#' + esc(e.pulse.n) + ' <span class="dim">' + esc(String(e.pulse.seed || '').slice(0, 10)) + '…</span>', '', '/app#seed');
    // our own usage counters show only once they mean something (same thresholds as the home tiles)
    if (e.scans != null && e.scans >= 50) it('WALLETS SCANNED', esc(F.int(e.scans)));
    if (e.bindings != null && e.bindings >= 10) it('Q-BINDS', esc(F.int(e.bindings)), '', '/registry');
    (e.movers || []).slice(0, 8).forEach((m) => it('$' + String(m.symbol || '').slice(0, 12), esc(F.usd(m.mcapUsd)) + (m.volUsd == null ? '' : ' <span class="dim">24h vol ' + esc(F.usd(m.volUsd)) + (m.volScope === 'main pool' ? ' main pool' : '') + '</span>'), '', SX.tokHref(m.ca)));
    if (stats) {
      if (stats.transactions_today) it('TXS / DAY', esc(F.int(Number(stats.transactions_today))) + ' <span class="dim">Blockscout daily</span>');
      if (stats.average_block_time) it('AVG BLOCK', esc((Number(stats.average_block_time) / 1000).toFixed(2)) + 's');
      if (stats.total_addresses) it('ADDRESSES', esc(F.compact(Number(stats.total_addresses))));
    }
    return out.join('');
  }
  function paintTrack() {
    const el = $('[data-tick-track]'); if (!el) return;
    const html = tickItems();
    if (!html || html === tickHtml) return;
    tickHtml = html;
    el.innerHTML = html + html;
    const w = el.scrollWidth / 2; el.style.animationDuration = Math.max(30, w / 42) + 's';
  }
  SX.tickFeed = (d) => { engineTick = Object.assign({}, engineTick, d); paintTrack(); };
  function tick() {
    const bEl = $('[data-tick="block"]'); if (!bEl) return;
    const gEl = $('[data-tick="gas"]'), eEl = $('[data-tick="eth"]'), dot = $('[data-tick-dot]'), bl = $('[data-tick-blocklink]');
    C.subscribe((h, s) => {
      if (h) {
        SX.roll(bEl, h.block, F.int, 1.2);
        if (bl) bl.href = CHAINS.robinhood.explorer + '/block/' + h.block;
        if (gEl && h.gasWei != null) gEl.textContent = F.gwei(h.gasWei);
        if (dot) dot.classList.toggle('is-x', !h.ok);
      }
      if (s && eEl && s.coin_price) eEl.textContent = F.usd(Number(s.coin_price), { compact: false });
      paintTrack();
    });
    // engine numbers for the moving part (feed newest + 24h launches, stats, pulse, $SPYNX)
    const pull = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const f = await SX.api('/api/feed?sort=new&limit=40', { ttl: 10000 });
        const items = (f && f.items) || [];
        const now = f.ts || Date.now() / 1000, hr = items.filter((x) => now - x.createdAt <= 3600).length;
        SX.tickFeed({ newest: items[0], launches1h: items.length && hr === items.length ? hr + '+' : hr });
      } catch (e) {}
      try { const v = await SX.api('/api/feed?sort=volume&limit=8', { ttl: 25000 }); SX.tickFeed({ movers: (v.items || []).slice(0, 6) }); } catch (e) {}
      try { const st = await SX.api('/api/stats', { ttl: 30000 }); SX.tickFeed({ scans: st.walletsScanned, bindings: st.bindings, pulses: st.pulses }); } catch (e) {}
      try { const sd = await SX.api('/api/seed/latest', { ttl: 60000 }), p = sd.pulse || sd; if (p && p.n != null) SX.tickFeed({ pulse: { n: p.n, seed: p.seed } }); } catch (e) {}
      if (SX.ca()) { try { const t = await SX.api('/api/token?ca=' + SX.ca(), { ttl: 20000 }); const m = (t && t.market) || {}; SX.tickFeed({ token: { priceUsd: m.priceUsd, change24h: m.change24hPct, marketCapUsd: m.mcapUsd } }); } catch (e) {} }
    };
    pull(); setInterval(pull, 15000);
    SX.on('config', pull);
  }
  SX.ready(tick);
})();
