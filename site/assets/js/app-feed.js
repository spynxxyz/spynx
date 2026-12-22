/* SPYNX terminal · Launch Feed (engine /api/feed: Pons, cached ≤ 10 s) and Watchlist with alerts.
   Alerts run only while a SPYNX terminal tab is open: token prices from DexScreener's public API (one batched call),
   Pons-only tokens from the engine, wallets from public RPC (nonce = a new signed tx), new launches from the feed. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, C = SX.chain, A = window.SXApp, WL = A.watch;
  const FK = 'sx:feed', AK = 'sx:alertlog', LK = 'sx:feedalert';
  const load = (k, d) => { try { return Object.assign({}, d, JSON.parse(localStorage.getItem(k) || 'null')); } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  let seenLaunch = null, feedNew = 0;

  /* ───────── feed ───────── */
  const COLS = [['', ''], ['age', 'Age'], ['name', 'Token'], ['stage', 'Stage'], ['priceUsd', 'Price', 1], ['mcapUsd', 'Mcap', 1], ['volUsd', 'Vol 24h', 1], ['trades', 'Trades', 1], ['taxBps', 'Tax', 1], ['quote', 'Quote'], ['fee', 'Fees to'], ['', '']];
  function row(x, isNew, sel) {
    const fr = x.feeRecipient || {};
    return '<tr class="is-click' + (isNew ? ' is-new' : '') + (sel ? ' is-sel' : '') + '" data-ca="' + esc(x.ca) + '" data-href="/radar/' + esc(x.ca) + '">' +
      '<td>' + A.star({ kind: 'token', id: x.ca, sym: x.symbol, name: x.name, art: x.artwork }) + '</td>' +
      '<td>' + A.ago(x.createdAt) + '</td>' +
      '<td class="t-l"><div class="tok">' + SX.art(x.artwork, x.symbol) + '<div><b>' + esc(x.name || '—') + '</b><span>$' + esc(x.symbol || '') + '</span></div></div></td>' +
      '<td><span class="chip ' + (x.stage === 'graduated' ? 'chip--up' : 'chip--cy') + '">' + esc(x.stage || '—') + '</span></td>' +
      '<td class="r">' + esc(F.usd(x.priceUsd)) + '</td><td class="r ink">' + esc(F.usd(x.mcapUsd)) + '</td><td class="r"' + (x.volSource ? ' title="' + esc(x.volSource + (x.volAgeSec > 120 ? ' · read ' + Math.round(x.volAgeSec / 60) + ' min ago' : '')) + '"' : '') + '>' + esc(F.usd(x.volUsd)) + (x.volScope === 'main pool' ? ' <small class="dim">main pool</small>' : '') + '</td><td class="r">' + esc(F.int(x.trades)) + '</td>' +
      '<td class="r ' + (x.taxBps ? 'warn' : '') + '">' + esc(F.bps(x.taxBps || 0)) + '</td><td>' + esc((x.quote && x.quote.symbol) || '—') + '</td>' +
      '<td>' + esc(fr.type || '—') + '</td>' +
      '<td class="r"><a class="go" href="/radar/' + esc(x.ca) + '">' + SX.icon('radar') + 'Radar</a></td></tr>';
  }
  A.panes.feed = (el, arg, c) => {
    const st = load(FK, { sort: 'new', stage: '', quote: '', maxTax: '', minVol: '', q: '', auto: true });
    const la = load(LK, { on: false });
    feedNew = 0; paintFeedN();
    const r = A.headR('<span class="rfr" data-rfr><svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="8" stroke="#1A1F2B"/><circle data-rc cx="10" cy="10" r="8" stroke="#3EE6F0" pathLength="100" stroke-dasharray="100 100"/></svg><span data-rt>live</span></span>' +
      '<button class="tog" type="button" data-auto aria-pressed="' + st.auto + '">Auto</button><button class="tog" type="button" data-lalert aria-pressed="' + la.on + '" title="Notify me about new launches that match these filters">' + SX.icon('bell').replace('<svg', '<svg width="13" height="13"') + 'Alert</button>');
    const sel = (k, opts) => '<select class="sel" data-f="' + k + '" aria-label="' + k + '">' + opts.map((o) => '<option value="' + o[0] + '"' + (String(st[k]) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>';
    el.innerHTML = '<div class="movers" data-movers></div>' +
      '<div class="toolbar"><div class="seg" data-sort>' + [['new', 'New'], ['volume', 'Movers'], ['mcap', 'Mcap']].map((s) => '<button type="button" data-v="' + s[0] + '" aria-pressed="' + (st.sort === s[0]) + '">' + s[1] + '</button>').join('') + '</div>' +
        sel('stage', [['', 'All stages'], ['curve', 'Curve'], ['graduated', 'Graduated']]) + sel('quote', [['', 'Any quote'], ['eth', 'ETH quote'], ['other', 'Other quote']]) +
        sel('maxTax', [['', 'Any tax'], ['0', 'No tax'], ['100', 'Tax ≤ 1%'], ['200', 'Tax ≤ 2%'], ['500', 'Tax ≤ 5%']]) + sel('minVol', [['', 'Any volume'], ['100', '24h vol ≥ $100'], ['1000', '24h vol ≥ $1K'], ['10000', '24h vol ≥ $10K']]) +
        '<span class="sp"></span><input class="inp" data-qf value="' + esc(st.q) + '" placeholder="Search name or symbol" spellcheck="false" aria-label="Search"></div>' +
      '<div class="pnl"><div class="feedtbl" data-wrap><table class="tbl"><thead><tr>' + COLS.map((x) => '<th' + (x[0] && x[0] !== 'fee' && x[0] !== 'quote' ? ' data-sort="' + x[0] + '"' : '') + (x[2] ? ' class="r"' : '') + '>' + x[1] + '</th>').join('') + '</tr></thead><tbody data-rows><tr><td colspan="12">' + SX.skel(10, [26, 40, 160, 70, 70, 70, 70, 50, 40, 40, 60]) + '</td></tr></tbody></table></div><div class="more" data-more hidden><button class="btn btn--sm" type="button">Load older launches</button></div></div>' +
      '<p class="src mt16" data-fmeta></p>';
    const rows = $('[data-rows]', el), meta = $('[data-fmeta]', el), more = $('[data-more]', el);
    let items = [], seen = new Set(), first = true, cur = null, csort = null, casc = false, selIdx = -1, tick = 10, older = [];
    const params = () => { const p = new URLSearchParams({ sort: st.sort, limit: '40' }); ['stage', 'quote', 'maxTax', 'minVol', 'q'].forEach((k) => { if (st[k] !== '' && st[k] != null) p.set(k, st[k]); }); return p; };
    const val = (x, k) => (k === 'age' ? -x.createdAt : k === 'name' ? String(x.symbol || '').toLowerCase() : k === 'stage' ? x.stage : x[k] == null ? -1 : x[k]);
    const paint = (fresh) => {
      let L = items.concat(older);
      if (csort) L = L.slice().sort((a, b) => { const va = val(a, csort), vb = val(b, csort); return (va > vb ? 1 : va < vb ? -1 : 0) * (casc ? 1 : -1); });
      rows.innerHTML = L.length ? L.map((x, i) => row(x, fresh && fresh.has(x.ca), i === selIdx)).join('') : '<tr><td colspan="12">' + SX.empty('No launch matches these filters', 'Loosen a filter or clear the search. The engine filters the newest page Pons returns.', 'feed') + '</td></tr>';
      $$('th[data-sort]', el).forEach((th) => { th.classList.toggle('is-sorted', th.dataset.sort === csort); th.classList.toggle('is-asc', th.dataset.sort === csort && casc); });
    };
    const pull = async () => {
      tick = 10;
      try {
        const d = await SX.api('/api/feed?' + params(), { ttl: 8000 });
        if (!c.alive()) return;
        const fresh = new Set();
        (d.items || []).forEach((x) => { if (!first && !seen.has(x.ca)) fresh.add(x.ca); seen.add(x.ca); });
        items = d.items || []; cur = d.nextCursor; first = false;
        paint(fresh);
        more.hidden = !(st.sort === 'new' && cur);
        meta.innerHTML = (SX.isExample(d) ? '<span class="ex">EXAMPLE</span> ' : '') + 'Pons launch list via the SPYNX engine · read ' + esc(F.utc(d.cachedAt || d.ts)) + (d.filtered ? ' · ' + esc(d.filtered) + ' hidden by filters on this page' : '') + ' · ETH ' + esc(F.usd(d.quoteUsd)) + ' · <a href="' + esc(d.source || 'https://ponsfamily.com') + '" target="_blank" rel="noopener">source</a>';
        if (fresh.size && st.sort === 'new') SX.toast(fresh.size + ' new launch' + (fresh.size > 1 ? 'es' : ''));
      } catch (e) { if (!c.alive()) return; if (!items.length) { rows.innerHTML = '<tr><td colspan="12"></td></tr>'; SX.fail(rows.querySelector('td'), e, pull); } else meta.textContent = 'Last refresh failed: ' + e.message + ' Retrying.'; if (e.status === 429) tick = Math.max(10, e.retryAfter || 30); }
    };
    const movers = async () => {
      const box = $('[data-movers]', el);
      try {
        const d = await SX.api('/api/feed?sort=volume&limit=8', { ttl: 25000 });
        if (!c.alive()) return;
        box.innerHTML = (d.items || []).slice(0, 8).map((x) => '<a class="mv" href="/radar/' + esc(x.ca) + '">' + SX.art(x.artwork, x.symbol) + '<b>$' + esc(x.symbol) + '</b><span' + (x.volSource ? ' title="' + esc(x.volSource) + '"' : '') + '>' + esc(x.volUsd == null ? 'n/a' : F.usd(x.volUsd)) + ' 24h vol' + (x.volScope === 'main pool' ? ' (main pool)' : '') + ' · ' + esc(F.usd(x.mcapUsd)) + '</span></a>').join('');
      } catch (e) { box.innerHTML = ''; }
    };
    const refresh = () => { older = []; selIdx = -1; first = true; seen = new Set(); store(FK, st); pull(); };
    c.dom($('[data-sort]', el), 'click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; st.sort = b.dataset.v; $$('[data-sort] button', el).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); csort = null; refresh(); });
    $$('[data-f]', el).forEach((s) => c.dom(s, 'change', () => { st[s.dataset.f] = s.value; refresh(); if (la.on) { Object.assign(la, pick(st)); store(LK, la); } }));
    let qt = null; c.dom($('[data-qf]', el), 'input', (e) => { clearTimeout(qt); qt = setTimeout(() => { st.q = e.target.value.trim().slice(0, 40); refresh(); }, 450); });
    c.dom($('thead', el), 'click', (e) => { const th = e.target.closest('th[data-sort]'); if (!th) return; if (csort === th.dataset.sort) { if (casc) csort = null; else casc = true; } else { csort = th.dataset.sort; casc = th.dataset.sort === 'name'; } paint(); });
    c.dom($('button', more), 'click', async () => {
      const b = $('button', more); b.classList.add('is-busy');
      try { const p = params(); p.set('cursor', cur); const d = await SX.api('/api/feed?' + p, { ttl: 30000 }); older = older.concat(d.items || []); cur = d.nextCursor; more.hidden = !cur; paint(); } catch (e) { SX.toast(e.message); }
      b.classList.remove('is-busy');
    });
    const auto = $('[data-auto]'), rc = $('[data-rc]'), rt = $('[data-rt]');
    c.dom(auto, 'click', () => { st.auto = !st.auto; auto.setAttribute('aria-pressed', String(st.auto)); store(FK, st); });
    const lal = $('[data-lalert]');
    c.dom(lal, 'click', async () => {
      la.on = !la.on;
      if (la.on) { Object.assign(la, pick(st)); const p = await SX.askNotify(); SX.toast(p === 'granted' ? 'New-launch alerts on for these filters (while this tab is open).' : 'Alerts on. Browser notifications are blocked, so they show here as toasts.'); }
      store(LK, la); lal.setAttribute('aria-pressed', String(la.on));
    });
    c.every(1000, () => {
      if (!st.auto) { rt.textContent = 'paused'; rc.setAttribute('stroke-dasharray', '0 100'); return; }
      tick--; rc.setAttribute('stroke-dasharray', Math.max(0, tick * 10) + ' 100'); rt.textContent = 'next ' + Math.max(0, tick) + 's';
      if (tick <= 0) pull();
    });
    // keyboard: j / k move, enter opens radar, s stars
    c.dom(document, 'keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || $('.dlg') || $('.cmdk')) return;
      const trs = $$('tr[data-ca]', rows); if (!trs.length) return;
      if (e.key === 'j' || e.key === 'k') { e.preventDefault(); selIdx = Math.max(0, Math.min(trs.length - 1, selIdx + (e.key === 'j' ? 1 : -1))); trs.forEach((t, i) => t.classList.toggle('is-sel', i === selIdx)); trs[selIdx].scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'Enter' && selIdx >= 0) { e.preventDefault(); A.go('radar', trs[selIdx].dataset.ca); }
      else if ((e.key === 's' || e.key === 'S') && selIdx >= 0) { e.preventDefault(); const s = $('[data-star]', trs[selIdx]); if (s) s.click(); }
    });
    pull(); movers(); c.every(30000, movers);
  };
  const pick = (st) => ({ stage: st.stage, quote: st.quote, maxTax: st.maxTax, minVol: st.minVol });
  function paintFeedN() { const b = $('[data-feed-n]'); if (b) { b.hidden = !feedNew || A.cur === 'feed'; b.textContent = feedNew > 99 ? '99+' : feedNew; } }

  /* ───────── alerts engine (runs while the terminal is open) ───────── */
  const alog = () => { try { return JSON.parse(localStorage.getItem(AK) || '[]'); } catch (e) { return []; } };
  function fire(title, body, url) {
    const l = alog(); l.unshift({ t: Math.floor(Date.now() / 1000), title, body, url }); store(AK, l.slice(0, 40));
    SX.notify(title, body, url); SX.emit('alert', l[0]);
  }
  const cool = new Map();
  const cooled = (k, ms) => { const t = cool.get(k) || 0; if (Date.now() - t < ms) return true; cool.set(k, Date.now()); return false; };
  A.tokenQuotes = new Map();
  async function checkTokens() {
    const toks = WL.all().filter((x) => x.kind === 'token');
    if (!toks.length) return;
    let pairs = [];
    try {
      const r = await fetch('https://api.dexscreener.com/tokens/v1/robinhood/' + toks.slice(0, 30).map((x) => x.id).join(','), { headers: { accept: 'application/json' } });
      if (r.ok) pairs = await r.json();
    } catch (e) {}
    const best = new Map();
    (Array.isArray(pairs) ? pairs : []).forEach((p) => { const k = String(p.baseToken && p.baseToken.address || '').toLowerCase(); if (!k) return; const o = best.get(k); if (!o || ((p.liquidity && p.liquidity.usd) || 0) > ((o.liquidity && o.liquidity.usd) || 0)) best.set(k, p); });
    for (const t of toks) {
      let q = null; const p = best.get(t.id);
      if (p) q = { price: Number(p.priceUsd), mcap: p.marketCap || p.fdv, vol24: p.volume && p.volume.h24, vol5: p.volume && p.volume.m5, pool: SX.poolName({ pair: p.pairAddress, dex: p.dexId }), ch1: p.priceChange && p.priceChange.h1, ch24: p.priceChange && p.priceChange.h24, src: 'dexscreener', ts: Date.now() / 1000 };
      else {
        try { const r = await SX.api('/api/token?ca=' + t.id, { ttl: 55000 }); const m = r.market || {}; q = { price: m.priceUsd, mcap: m.mcapUsd, vol24: m.vol24hUsd, ch1: m.change1hPct, ch24: m.change24hPct, src: 'pons', ts: Date.now() / 1000 }; } catch (e) { continue; }
      }
      if (!q || !q.price) continue;
      A.tokenQuotes.set(t.id, q);
      const rules = t.rules || {};
      const base = t.base || q.price;
      if (!t.base) WL.update(t.id, { base: q.price, baseAt: Math.floor(Date.now() / 1000) });
      const mv = (q.price - base) / base * 100;
      if (rules.pct && Math.abs(mv) >= rules.pct && !cooled('p' + t.id, 60000)) {
        fire('$' + (t.sym || '?') + ' ' + (mv > 0 ? '▲ ' : '▼ ') + F.pct(mv, 1), 'Price ' + F.usd(q.price) + ' (was ' + F.usd(base) + '). Mcap ' + F.usd(q.mcap) + '.', '/radar/' + t.id);
        WL.update(t.id, { base: q.price, baseAt: Math.floor(Date.now() / 1000) });
      }
      if (rules.vol && q.vol5 != null && q.vol24 >= 1000 && q.vol5 * 12 >= rules.vol * (q.vol24 / 24) && q.vol5 >= 100 && !cooled('v' + t.id, 15 * 60000)) {
        fire('$' + (t.sym || '?') + ' volume spike', F.usd(q.vol5) + ' traded in the last 5 min in its main pool' + (q.pool ? ' (' + q.pool + ')' : '') + ', ' + Math.round(q.vol5 * 12 / (q.vol24 / 24)) + '× that pool\'s 24h hourly pace.', '/radar/' + t.id);
      }
    }
    SX.emit('quotes');
  }
  A.walletState = new Map();
  async function checkWallets() {
    const ws = WL.all().filter((x) => x.kind === 'wallet');
    if (!ws.length) return;
    try {
      const res = await C.batch('robinhood', ws.slice(0, 30).flatMap((w) => [['eth_getTransactionCount', [w.id, 'latest']], ['eth_getBalance', [w.id, 'latest']]]));
      ws.slice(0, 30).forEach((w, i) => {
        const n = res[i * 2].result != null ? Number(BigInt(res[i * 2].result)) : null, b = res[i * 2 + 1].result != null ? Number(BigInt(res[i * 2 + 1].result)) / 1e18 : null;
        if (n == null) return;
        const prev = w.nonce;
        A.walletState.set(w.id, { nonce: n, bal: b, ts: Date.now() / 1000 });
        if (prev != null && n > prev) {
          fire((prev === 0 ? 'Key exposed: ' : 'New tx: ') + F.short(w.id), prev === 0 ? 'This wallet just signed its first transaction on Robinhood Chain. Its public key is now on-chain.' : 'Signed ' + (n - prev) + ' new transaction' + (n - prev > 1 ? 's' : '') + ' on Robinhood Chain. Balance ' + F.eth(b) + '.', '/scan/' + w.id);
        }
        if (prev !== n) WL.update(w.id, { nonce: n });
      });
      SX.emit('quotes');
    } catch (e) {}
  }
  async function checkLaunches() {
    try {
      const d = await SX.api('/api/feed?sort=new&limit=40', { ttl: 10000 });
      const items = d.items || [];
      if (!seenLaunch) { seenLaunch = new Set(items.map((x) => x.ca)); return; }
      const fresh = items.filter((x) => !seenLaunch.has(x.ca));
      fresh.forEach((x) => seenLaunch.add(x.ca));
      if (!fresh.length) return;
      if (A.cur !== 'feed') { feedNew += fresh.length; paintFeedN(); }
      const la = load(LK, { on: false });
      if (!la.on) return;
      fresh.filter((x) => (!la.stage || x.stage === la.stage) && (!la.quote || (la.quote === 'eth' ? x.quote && x.quote.isNative : !(x.quote && x.quote.isNative))) && (la.maxTax === '' || la.maxTax == null || (x.taxBps || 0) <= Number(la.maxTax)) && (!la.minVol || (x.volUsd || 0) >= Number(la.minVol)))
        .slice(0, 3).forEach((x) => fire('New launch: $' + x.symbol, x.name + ' · ' + x.stage + ' · tax ' + F.bps(x.taxBps || 0) + ' · mcap ' + F.usd(x.mcapUsd), '/radar/' + x.ca));
    } catch (e) {}
  }
  A.startAlerts = () => {
    const loop = (fn, ms) => { const run = () => { if (document.visibilityState === 'visible' || 'Notification' in window) fn(); }; setTimeout(run, 1500); setInterval(run, ms); };
    loop(checkTokens, 30000); loop(checkWallets, 20000); loop(checkLaunches, 15000);
    SX.on('watch', () => { checkTokens(); checkWallets(); });
  };

  /* ───────── watchlist pane ───────── */
  A.panes.watch = (el, arg, c) => {
    const perm = () => {
      const p = SX.notifyPerm();
      return '<div class="perm">' + SX.icon('bell').replace('<svg', '<svg width="18" height="18"') + '<p>' + (p === 'granted' ? '<b>Browser alerts are on.</b> They fire while a SPYNX terminal tab is open; close the tab and they stop. Nothing runs on a server for you.' : p === 'denied' ? '<b>Notifications are blocked</b> in this browser, so alerts show as toasts in this tab. Allow them in the site settings to get system alerts.' : p === 'unsupported' ? 'This browser has no notifications; alerts show as toasts in this tab.' : 'Alerts run <b>while this tab is open</b>. Allow notifications to see them even when the tab is in the background.') + '</p>' + (p === 'default' ? '<button class="btn btn--q btn--sm" type="button" data-perm>Enable alerts</button>' : '<span class="chip ' + (p === 'granted' ? 'chip--up' : 'chip--warn') + '"><i></i>' + esc(p) + '</span>') + '</div>';
    };
    el.innerHTML = '<div data-perm-box>' + perm() + '</div>' +
      '<form class="qbar" data-add style="margin-bottom:16px"><input class="inp" name="a" placeholder="Add a token CA or a wallet address (0x…)" spellcheck="false" autocomplete="off" aria-label="Add to watchlist"><button class="btn btn--pri" type="submit">' + SX.icon('plus') + 'Watch</button></form>' +
      '<div class="g21"><div class="col"><div class="pnl"><div class="pnl__hd"><h3>Tokens</h3><span class="sp"></span><span class="pnl__meta">price: DexScreener · Pons via engine</span></div><div data-wt></div></div>' +
      '<div class="pnl"><div class="pnl__hd"><h3>Wallets</h3><span class="sp"></span><span class="pnl__meta">nonce + balance: public RPC</span></div><div data-ww></div></div></div>' +
      '<div class="col"><div class="pnl"><div class="pnl__hd"><i class="ldot"></i><h3>Alert log</h3><span class="sp"></span><button class="lnk" type="button" data-clear>clear</button></div><div class="pnl__bd" data-log></div></div>' +
      '<div class="pnl"><div class="pnl__bd"><p class="hint"><b>How alerts work.</b> Tokens: a move of ±N% from the price when you starred it (or the last alert), and a volume spike when the last 5 minutes in its main pool trade at N× that pool’s 24h hourly pace. Wallets: any new signed transaction, with a special alert when a never-used wallet signs for the first time and its key becomes public. New launches: toggle <b>Alert</b> in the Launch Feed with your filters.</p></div></div></div></div>';
    const wt = $('[data-wt]', el), ww = $('[data-ww]', el), lg = $('[data-log]', el);
    const paint = () => {
      const all = WL.all(), toks = all.filter((x) => x.kind === 'token'), ws = all.filter((x) => x.kind === 'wallet');
      wt.innerHTML = toks.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>Token</th><th class="r">Price</th><th class="r">1h</th><th class="r">24h</th><th class="r">Mcap</th><th class="r">Since ★</th><th>Alert if</th></tr></thead><tbody>' + toks.map((t) => {
        const q = A.tokenQuotes.get(t.id) || {}, since = t.base && q.price ? (q.price - t.base) / t.base * 100 : null, r = t.rules || {};
        return '<tr class="is-click" data-href="/radar/' + esc(t.id) + '"><td>' + A.star(t) + '</td><td class="t-l"><div class="tok">' + SX.art(t.art, t.sym) + '<div><b>' + esc(t.name || t.sym || '—') + '</b><span>$' + esc(t.sym || '') + '</span></div></div></td><td class="r ink">' + esc(F.usd(q.price)) + '</td><td class="r ' + (q.ch1 > 0 ? 'up' : q.ch1 < 0 ? 'down' : '') + '">' + esc(F.pct(q.ch1)) + '</td><td class="r ' + (q.ch24 > 0 ? 'up' : q.ch24 < 0 ? 'down' : '') + '">' + esc(F.pct(q.ch24)) + '</td><td class="r">' + esc(F.usd(q.mcap)) + '</td><td class="r ' + (since > 0 ? 'up' : since < 0 ? 'down' : '') + '">' + esc(F.pct(since)) + '</td>' +
          '<td><span class="rule">±<input class="inp" type="number" min="1" max="500" step="1" value="' + esc(r.pct || '') + '" data-rule="pct" data-id="' + esc(t.id) + '" aria-label="Move percent">% · vol ×<input class="inp" type="number" min="2" max="50" step="1" value="' + esc(r.vol || '') + '" data-rule="vol" data-id="' + esc(t.id) + '" aria-label="Volume spike multiple"></span></td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="pnl__bd">' + SX.empty('No tokens yet', 'Star a token in the Launch Feed or the Radar, or paste a CA above.', 'star') + '</div>';
      ww.innerHTML = ws.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>Wallet</th><th class="r">Nonce</th><th class="r">Balance</th><th>Key</th><th>Alert</th></tr></thead><tbody>' + ws.map((w) => {
        const s = A.walletState.get(w.id) || {};
        const n = s.nonce != null ? s.nonce : w.nonce;
        return '<tr class="is-click" data-href="/scan/' + esc(w.id) + '"><td>' + A.star(w) + '</td><td>' + SX.addr(w.id) + '</td><td class="r">' + esc(F.int(n)) + '</td><td class="r">' + esc(s.bal != null ? F.eth(s.bal) : '—') + '</td><td>' + (n == null ? '—' : n > 0 ? '<span class="chip chip--exposed"><i></i>exposed</span>' : '<span class="chip chip--sealed"><i></i>sealed</span>') + '</td><td class="dim">every new signed tx</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="pnl__bd">' + SX.empty('No wallets yet', 'Watch any wallet from its Q-Scan, or paste an address above.', 'wallet') + '</div>';
      const L = alog();
      lg.innerHTML = L.length ? '<div class="al">' + L.slice(0, 20).map((x) => '<div class="al__i"><span>' + esc(F.utc(x.t, false)) + '</span><span><a class="lnk" href="' + esc(x.url || '#') + '"><b>' + esc(x.title) + '</b></a><br><span class="muted">' + esc(x.body) + '</span></span></div>').join('') + '</div>' : SX.empty('No alerts yet', 'They appear here and as notifications while this tab is open.', 'bell');
    };
    paint();
    c.on('quotes', paint); c.on('watch', paint); c.on('alert', paint);
    c.dom(el, 'change', (e) => { const i = e.target.closest('[data-rule]'); if (!i) return; const t = WL.get(i.dataset.id); if (!t) return; const v = Math.max(0, Math.min(500, Number(i.value) || 0)); const rules = Object.assign({}, t.rules, { [i.dataset.rule]: v || null }); WL.update(t.id, { rules }); SX.toast('Alert rule saved'); });
    c.dom(el, 'click', async (e) => {
      if (e.target.closest('[data-rule]')) { e.stopPropagation(); return; }
      if (e.target.closest('[data-perm]')) { await SX.askNotify(); $('[data-perm-box]', el).innerHTML = perm(); }
      if (e.target.closest('[data-clear]')) { store(AK, []); paint(); }
    }, true);
    const f = $('[data-add]', el);
    c.dom(f, 'submit', async (e) => {
      e.preventDefault(); const i = f.elements.a; const a = SX.extractAddr(i.value);
      if (!a) { i.classList.add('is-bad'); setTimeout(() => i.classList.remove('is-bad'), 1500); return; }
      const id = a.toLowerCase();
      if (WL.has(id)) { SX.toast('Already watching it'); return; }
      let isC = false; try { isC = await C.isContract('robinhood', id); } catch (er) {}
      if (isC) {
        try { const r = await SX.api('/api/token?ca=' + id, { ttl: 60000 }); WL.toggle({ kind: 'token', id, sym: r.symbol, name: r.name, art: r.artwork }); }
        catch (er) { SX.toast(er.code === 'not_a_token' ? 'That contract is not a token.' : er.message); return; }
      } else WL.toggle({ kind: 'wallet', id, sym: F.short(id) });
      i.value = ''; paint();
    });
  };
})();
