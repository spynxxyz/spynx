/* SPYNX home v2 — live data for the lab: CA block (hero only), HUD rails (block, gas, Q-Seed, launches, txs; own-usage
   counters only past their thresholds), newest-launch rail, control deck (exposure of the hottest Pons token, chain
   pulse, engine status, receipt signer), hotspot panels, public keys rebuilt in the browser from live transactions,
   chapter widgets (EXAMPLE scan of a busy wallet, Q-Bind message with the live block, latest Q-Seed verified here),
   the trading wall (real feed + Radar donut). Every number is real and says where it comes from. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, C = SX.chain;
  const EXAMPLE_WALLET = '0x15d24b87794b22c283138149560136fce2e0aca1';
  const OWN_MIN = { scans: 50, binds: 10 };
  const S = { key: null, launches: [], feedTs: 0, launches1h: null, hot: null, pulse: null, pulseCheck: null, signer: null, stats: null, block: 0, blockHash: null, txs: [] };

  /* ───────── CA block: the only place the CA appears ───────── */
  function paintCA() {
    const box = $('#caBox'), val = $('#caVal'), btn = $('#caCopy');
    if (!box) return;
    const ca = SX.ca();
    if (ca) {
      if (box.dataset.ca === ca) return;
      box.dataset.ca = ca; box.dataset.state = 'live';
      val.innerHTML = '<span class="ca__a" data-value="' + esc(ca) + '" id="caText"><span>' + esc(ca.slice(0, 21)) + '</span><span>' + esc(ca.slice(21)) + '</span></span>';
      btn.disabled = false; btn.setAttribute('data-copy', ca); $('.copy__t', btn).textContent = 'COPY';
    } else {
      box.dataset.ca = ''; box.dataset.state = 'soon';
      val.innerHTML = '<span class="ca__soon">CA coming soon</span>';
      btn.disabled = true; btn.removeAttribute('data-copy'); $('.copy__t', btn).textContent = 'SOON';
    }
  }

  const set = (sel, txt) => { $$(sel).forEach((el) => { el.textContent = txt; }); };
  const hsv = (k, txt) => set('[data-hsv="' + k + '"]', txt);

  /* ───────── rolling hex (Q-Seed readouts) ───────── */
  const HEX = '0123456789abcdef';
  function rollHex(el, target, ms = 700) {
    if (!el || !target) return;
    if (SX.reduced) { el.textContent = target; return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms), n = Math.floor(target.length * k);
      let s = target.slice(0, n);
      for (let i = n; i < target.length; i++) s += target[i] === 'x' && i === 1 ? 'x' : HEX[(Math.random() * 16) | 0];
      el.textContent = s;
      if (k < 1) requestAnimationFrame(step); else el.textContent = target;
    };
    requestAnimationFrame(step);
  }

  /* ───────── left rail: chain readouts ───────── */
  function rail() {
    const r = (k) => $('[data-r="' + k + '"]');
    const blk = $('[data-rd="block"]'), tick = $('[data-r-tick]');
    let lastB = 0;
    C.subscribe((h, s) => {
      if (h && h.block) {
        SX.roll(r('block'), h.block, F.int, .6); if (blk) blk.href = SX.explorer('block', h.block);
        if (h.block !== lastB && tick) { tick.classList.remove('is-on'); void tick.offsetWidth; tick.classList.add('is-on'); }
        lastB = h.block;
        if (h.gasWei != null) r('gas').textContent = F.gwei(h.gasWei);
      }
      if (s) {
        if (s.transactions_today != null) SX.roll(r('txs'), Number(s.transactions_today), F.int);
        if (s.average_block_time) set('[data-pulse-bt]', (Number(s.average_block_time) / 1000).toFixed(2) + 's');
      }
      const dot = $('[data-rail-dot]'); if (dot) dot.classList.toggle('is-x', !!(h && h.ok === false));
    });
    // Q-Seed hex re-rolls every few seconds so the readout stays alive; the value is always the latest pulse
    setInterval(() => { if (S.pulse && document.visibilityState === 'visible') rollHex(r('seed'), String(S.pulse.seed).slice(0, 12), 520); }, 7000);
  }
  function ownCounters(st) {
    const sc = $('[data-rd="scans"]'), bi = $('[data-rd="binds"]');
    const okS = st.walletsScanned != null && st.walletsScanned >= OWN_MIN.scans, okB = st.bindings != null && st.bindings >= OWN_MIN.binds;
    if (sc) { sc.hidden = !okS; if (okS) SX.roll($('[data-r="scans"]'), st.walletsScanned, F.int); }
    if (bi) { bi.hidden = !okB; if (okB) SX.roll($('[data-r="binds"]'), st.bindings, F.int); }
    const wb = $('[data-wb-count]');
    if (wb) { wb.hidden = !okB; if (okB) wb.textContent = F.int(st.bindings) + ' bound in the registry'; }
    if (okB) hsv('bind', F.int(st.bindings) + ' bound');
  }

  /* ───────── engine: health, signer, stats, seed ───────── */
  let engN = 0;
  async function engine() {
    const dot = $('[data-eng-dot]'), el = $('[data-eng]'), es = $('[data-eng-s]');
    try {
      const t0 = performance.now();
      const h = await SX.api('/api/health', { ttl: 0 });
      const ms = Math.round(performance.now() - t0);
      engN++;
      S.signer = h.signer;
      if (dot) dot.className = 'ldot' + (h.ok && h.db === 'ok' ? '' : ' is-w');
      // the first call shares the page-load rush; the round trip shown is from the next, quiet call
      if (el) el.textContent = (h.ok ? 'online' : 'degraded') + (engN > 1 ? ' · ' + ms + ' ms' : '');
      if (engN === 1) setTimeout(engine, 4000);
      if (es) es.textContent = 'v' + (h.version || '1') + ' · db ' + (h.db || '—') + ' · chain ' + (h.chainId || 4663);
      set('[data-signer]', F.short(h.signer, 4));
      $$('[data-signer]').forEach((x) => { x.title = h.signer; });
      checkPulse();
    } catch (e) {
      if (dot) dot.className = 'ldot is-x';
      if (el) el.textContent = 'unreachable';
      if (es) es.textContent = String(e.message || e).slice(0, 48);
    }
  }
  async function stats() {
    try { const st = await SX.api('/api/stats', { ttl: 30000 }); S.stats = st; ownCounters(st); } catch (e) {}
  }
  async function seed() {
    try {
      const s = await SX.api('/api/seed/latest', { ttl: 60000 });
      const p = s.pulse || s;
      if (!p || !p.seed) return;
      const fresh = !S.pulse || S.pulse.seed !== p.seed;
      S.pulse = p;
      if (fresh) {
        rollHex($('[data-r="seed"]'), String(p.seed).slice(0, 12));
        hsv('seed', '#' + p.n + ' · ' + String(p.seed).slice(0, 8) + '…');
        const n = $('[data-wq-n]'); if (n) n.textContent = '#' + p.n;
        const hr = $('[data-wq-hour]'); if (hr) hr.textContent = String(p.hour || '').replace('T', ' ').replace(/:00Z$/, ' UTC').replace(/Z$/, ' UTC');
        rollHex($('[data-wq-seed]'), String(p.seed), 1100);
        const b = $('[data-wq-block]'); if (b) b.textContent = F.int(p.block);
        SX.tickFeed({ pulse: { n: p.n, seed: p.seed } });
        checkPulse();
        if (openKey === 'seed') panel('seed');
      }
    } catch (e) { const el = $('[data-wq-seed]'); if (el && !S.pulse) el.textContent = 'the pulse loads from the SPYNX engine'; }
  }
  // recompute the seed and check the engine signature right here (kit/verify.js, same code as /verify)
  function checkPulse() {
    const p = S.pulse; if (!p || !S.signer || !window.SpynxVerify) return;
    let r;
    try { r = SpynxVerify.pulse(p, null, S.signer); } catch (e) { return; }
    S.pulseCheck = r;
    const mark = (sel, ok, txt) => { const el = $(sel); if (!el) return; el.classList.toggle('is-ok', !!ok); el.innerHTML = '<i class="ldot' + (ok ? '' : ' is-x') + '"></i>' + txt; };
    mark('[data-wq-c1]', r.seedMatch, r.seedMatch ? 'seed recomputed here ✓' : 'seed mismatch');
    mark('[data-wq-c2]', r.sigValid, r.sigValid ? 'engine signature ✓' : 'signature not by the engine');
    const c3 = $('[data-wq-c3]'); if (c3) { c3.classList.add('is-ok'); const d = c3.querySelector('.ldot'); if (d) d.className = 'ldot'; }
    if (openKey === 'seed') panel('seed');
  }

  /* ───────── live blocks: public keys rebuilt here, chain pulse, Q-Bind preview ───────── */
  const SIGNED = new Set(['0x0', '0x1', '0x2', '0x3', '0x4']);
  async function blockLoop() {
    if (document.visibilityState === 'visible') {
      try {
        const b = await C.rpc('robinhood', 'eth_getBlockByNumber', ['latest', true]);
        const n = C.hexN(b.number);
        if (n && n !== S.block) {
          S.block = n; S.blockHash = b.hash;
          const all = b.transactions || [];
          S.txs.push(all.length); if (S.txs.length > 48) S.txs.shift();
          spark();
          paintBind();
          const txs = all.filter((t) => SIGNED.has(String(t.type)));
          const tx = txs[Math.floor(Math.random() * txs.length)];
          if (tx && window.SpynxRecover) {
            try {
              const r = SpynxRecover.fromRpcTx(tx);
              if (r.match) {
                S.key = { pk: r.publicKey, addr: r.address, tx: tx.hash, block: n };
                const kEl = $('[data-qd-key]'), okEl = $('[data-qd-ok]');
                if (kEl) { kEl.textContent = r.publicKey; kEl.title = 'Public key of ' + r.address; }
                if (okEl) okEl.innerHTML = 'keccak256(key)[12:] = ' + esc(F.short(r.address, 6)) + ' ✓ · <a href="' + SX.explorer('tx', tx.hash) + '" target="_blank" rel="noopener">tx ' + esc(F.short(tx.hash, 4)) + '</a>';
                hsv('scan', r.publicKey.slice(0, 10) + '…');
                if (openKey === 'scan') panel('scan');
              }
            } catch (e) { /* unsupported tx type: skip */ }
          }
        }
      } catch (e) { /* the ticker shows RPC state */ }
    }
    setTimeout(blockLoop, 3200);
  }
  function spark() {
    const el = $('[data-pulse-spark]'); if (!el) return;
    el.innerHTML = SX.spark(S.txs, { w: 200, h: 20, color: '#46E0F0' });
    set('[data-pulse-last]', F.int(S.txs[S.txs.length - 1]));
  }
  function paintBind() {
    $$('[data-pv-block]').forEach((b) => { if (S.block) b.textContent = S.block + ' ' + (S.blockHash ? S.blockHash.slice(0, 18) + '…' : ''); });
    $$('[data-pv-now]').forEach((n) => { n.textContent = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); });
  }

  /* ───────── feed: trading wall table, newest-launch rail, launches per hour ───────── */
  const tokImg = (x, s = 24) => SX.art(x.artwork, x.symbol, s);
  let seen = new Set(), first = true;
  async function feed() {
    const rowsEl = $('[data-tp-rows]'), meta = $('[data-tp-meta]');
    try {
      const f = await SX.api('/api/feed?sort=new&limit=40', { ttl: 12000 });
      const all = f.items || [], items = all.slice(0, 12);
      const now = f.ts || Date.now() / 1000, hr = all.filter((x) => now - x.createdAt <= 3600).length;
      S.launches = items; S.feedTs = f.ts || f.cachedAt || Date.now() / 1000;
      S.launches1h = all.length && hr === all.length ? hr + '+' : hr;
      const lEl = $('[data-r="launches"]');
      if (lEl) { if (typeof S.launches1h === 'string') { lEl.textContent = S.launches1h; lEl._v = null; } else SX.roll(lEl, hr, F.int); }
      hsv('feed', S.launches1h + ' new · 1h');
      const isNew = (x) => !first && !seen.has(x.ca);
      if (rowsEl) {
        rowsEl.innerHTML = items.slice(0, 10).map((x) => '<tr class="is-click' + (isNew(x) ? ' is-new' : '') + '" data-href="/radar/' + esc(x.ca) + '">' +
          '<td>' + esc(F.ago(x.createdAt)) + '</td>' +
          '<td class="t-l"><div class="tok">' + tokImg(x) + '<div><b>' + esc(x.name || '—') + '</b><span>$' + esc(x.symbol || '') + '</span></div></div></td>' +
          '<td><span class="chip ' + (x.stage === 'graduated' ? 'chip--up' : 'chip--mute') + '">' + esc(x.stage || '—') + '</span></td>' +
          '<td class="r">' + esc(F.usd(x.mcapUsd)) + '</td><td class="r"' + (x.volSource ? ' title="' + esc(x.volSource) + '"' : '') + '>' + esc(F.usd(x.volUsd)) + (x.volScope === 'main pool' ? ' <small class="dim">main pool</small>' : '') + '</td><td class="r">' + esc(F.int(x.trades)) + '</td>' +
          '<td class="r">' + esc(x.taxBps ? F.bps(x.taxBps) : '0%') + '</td><td>' + esc((x.quote && x.quote.symbol) || '—') + '</td></tr>').join('') || '<tr><td colspan="8">' + SX.empty('No launches returned', 'Pons answered with an empty list.') + '</td></tr>';
      }
      if (meta) meta.textContent = SX.isExample(f) ? 'EXAMPLE data' : 'Pons · updated ' + F.utc(S.feedTs);
      railFeed(items, isNew);
      items.forEach((x) => seen.add(x.ca)); first = false;
      if (openKey === 'feed') panel('feed');
      hot();
    } catch (e) {
      if (rowsEl) { rowsEl.innerHTML = ''; const tr = document.createElement('tr'), td = document.createElement('td'); td.colSpan = 8; tr.appendChild(td); rowsEl.appendChild(tr); SX.fail(td, e, feed); }
      if (meta) meta.textContent = 'offline';
      const tr = $('[data-nf-track]'); if (tr && !S.launches.length) tr.innerHTML = '<div class="nf__i"><span></span><span class="nf__n"><b>Feed offline</b><span>' + esc(String(e.message || e).slice(0, 40)) + '</span></span><span></span></div>';
    }
  }
  function railFeed(items, isNew) {
    const tr = $('[data-nf-track]'); if (!tr || !items.length) return;
    const row = (x) => '<a class="nf__i' + (isNew(x) ? ' is-new' : '') + '" href="/radar/' + esc(x.ca) + '">' + tokImg(x, 26) +
      '<span class="nf__n"><b>$' + esc(x.symbol || '—') + '</b><span>' + esc(x.name || '') + '</span></span>' +
      '<span class="nf__m"><b>' + esc(F.usd(x.mcapUsd)) + '</b><span>' + esc(F.ago(x.createdAt)) + '</span></span></a>';
    const list = items.slice(0, 10).map(row).join('');
    tr.innerHTML = list + list;   // doubled for the seamless loop
    tr.style.setProperty('--nfd', (items.slice(0, 10).length * 3.6) + 's');
    tr.classList.toggle('is-run', !SX.reduced);
  }

  /* ───────── the hottest Pons token: exposure meter, wall donut, Radar hotspot ───────── */
  let hotAt = 0;
  async function hot() {
    if (Date.now() - hotAt < 120000) return;
    hotAt = Date.now();
    try {
      const top = await SX.api('/api/feed?sort=volume&limit=5', { ttl: 60000 });
      const t = (top.items || [])[0]; if (!t) return;
      const hd = await Promise.race([C.bs('robinhood', '/tokens/' + t.ca + '/holders', { ttl: 60000, timeout: 5000 }), SX.sleep(5200).then(() => null)]).catch(() => null);
      const list = hd && hd.items ? hd.items.map((x) => x.address && x.address.hash).filter(Boolean).slice(0, 50) : null;
      const r = await SX.api('/api/token?ca=' + t.ca + (list && list.length ? '&holders=' + list.join(',') : ''), { ttl: 60000 });
      const m = r.metrics || {}, pct = m.exposedPct;
      const read = (r.holders || []).filter((h) => h.status != null).length;
      S.hot = { ca: t.ca, sym: r.symbol || t.symbol, pct, top10: m.top10PctExPools, n: read, total: (r.holders || []).length, mcap: (r.market && r.market.mcapUsd) || t.mcapUsd, ex: SX.isExample(r) };
      paintHot();
    } catch (e) { hotAt = Date.now() - 90000; set('[data-dx-s]', 'Radar answer pending, retrying shortly'); }
  }
  function paintHot() {
    const h = S.hot; if (!h) return;
    const known = h.pct != null && h.n > 0;
    set('[data-dx-sym]', '$' + h.sym);
    const bar = $('[data-dx-bar]'); if (bar) bar.style.setProperty('--p', known ? Math.max(1, Math.min(100, h.pct)).toFixed(1) + '%' : '0%');
    set('[data-dx-pct]', known ? h.pct.toFixed(1) + '%' : 'n/a');
    set('[data-dx-s]', known ? 'of supply in exposed wallets · top ' + h.n + ' holders read on-chain' : 'holders not readable right now, so exposure is unknown');
    const ex = $('[data-deck-exp]'); if (ex) ex.href = SX.tokHref(h.ca);
    hsv('radar', known ? '$' + h.sym + ' ' + Math.round(h.pct) + '% exposed' : '$' + h.sym);
    // wall donut
    const sym = $('[data-mr-sym]'); if (sym) { sym.textContent = '$' + h.sym; sym.href = SX.tokHref(h.ca); }
    const go = $('[data-mr-go]'); if (go) go.href = SX.tokHref(h.ca);
    set('[data-mr-pct]', known ? Math.round(h.pct) + '%' : 'n/a');
    set('[data-mr-top10]', h.top10 != null ? F.pctU(h.top10) : '—');
    set('[data-mr-n]', h.total ? h.n + ' of ' + h.total : '—');
    set('[data-mr-mcap]', F.usd(h.mcap));
    $$('[data-mr-arc]').forEach((arc) => {
      const v = known ? Math.max(0, Math.min(100, h.pct)) : 0; const g = SX.gsap();
      if (g) g.to(arc, { attr: { 'stroke-dasharray': v + ' 100' }, duration: 1.4, ease: 'power3.out' }); else arc.setAttribute('stroke-dasharray', v + ' 100');
    });
    if (openKey === 'radar') panel('radar');
  }

  /* ───────── Q-Scan chapter: EXAMPLE scan of a busy wallet, read live when it comes into view ───────── */
  function exampleScan() {
    const box = $('[data-wg-scan]'); if (!box) return;
    const run = async () => {
      try {
        const r = await SX.api('/api/scan?address=' + EXAMPLE_WALLET, { ttl: 300000 });
        const g = $('[data-ws-grade]'); if (g) { g.textContent = r.grade || '·'; g.className = 'qg qg--' + (r.grade || 'C'); }
        const st = $('[data-ws-status]'); if (st) { st.textContent = r.status || '—'; st.className = 'chip chip--' + String(r.status || 'mute').toLowerCase(); }
        set('[data-ws-var]', r.valueAtRiskUsd != null ? F.usd(r.valueAtRiskUsd) : r.status === 'CONTRACT' ? 'n/a (contract)' : '$0');
        const on = (r.chains || []).filter((c) => c.exposed).map((c) => (c.name || '').replace(' One', '') + ' (' + F.int(c.nonce) + ')');
        set('[data-ws-chains]', on.length ? on.join(' · ') : 'never signed');
        const pk = r.publicKey && r.publicKey.publicKey;
        const k = $('[data-ws-key]'); if (k) { k.textContent = pk ? pk.slice(0, 22) + '…' + pk.slice(-8) : '—'; k.title = pk || ''; }
        set('[data-ws-ms]', r.ms ? 'scanned in ' + (r.ms / 1000).toFixed(1) + ' s' : '');
      } catch (e) { const st = $('[data-ws-status]'); if (st) st.textContent = 'scan unavailable, open Q-Scan'; }
    };
    if (!('IntersectionObserver' in window)) { run(); return; }
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { io.disconnect(); run(); } }, { rootMargin: '1600px 0px' });
    io.observe(box);
  }

  /* ───────── hotspot panels ───────── */
  const HS = {
    scan: { n: 'U1', t: 'Q-Scan', art: '/assets/img/lab/scan-1280.webp?v=93de861d10', pos: '30% 38%', go: '/app#scan',
      p: 'What the eyes see: any wallet on four chains. If it has ever signed, SPYNX rebuilds its public key in your browser, proves it matches the address and grades the exposure from A to F.' },
    radar: { n: 'U2', t: 'Token Radar', art: '/assets/img/lab/scan-1280.webp?v=93de861d10', pos: '86% 50%', go: '/app#radar',
      p: 'What the ears pick up: every holder of a Robinhood Chain token, labelled, and how much of the supply sits in wallets whose key is already public.' },
    bind: { n: 'U4', t: 'Q-Bind', art: '/assets/img/lab/bind-1280.webp?v=8e9bf881fb', pos: '42% 52%', go: '/app#bind',
      p: 'The collar is the binding: an ML-DSA-65 key (NIST FIPS 204) made in your browser and tied to your wallet with two signatures. The registry is public and re-verifiable.' },
    feed: { n: 'U3', t: 'Launch Feed', art: '/assets/img/lab/plate-1280.webp?v=b71e787574', pos: '50% 82%', go: '/app#feed',
      p: 'The floor of the market: every new Pons launch on Robinhood Chain, refreshed about every 15 seconds, one click to Radar.' },
    seed: { n: 'U6', t: 'Q-Seed', art: '/assets/img/lab/seed-1280.webp?v=e25a3d09f4', pos: '50% 46%', go: '/app#seed',
      p: 'The machine above the cat: an hourly pulse from a quantum random number generator, chained with the latest block hash and signed. Fair Pick turns a pulse into a draw anyone can recompute.' },
  };
  let openKey = null, opener = null;
  function live(k) {
    const hd = (t) => '<div class="hl__hd"><i class="ldot"></i>' + esc(t) + '</div>';
    if (k === 'scan') {
      const x = S.key;
      return hd('Last key rebuilt here, from a live Robinhood tx') + (x
        ? '<code class="hl__code">' + esc(x.pk) + '</code><span class="hl__ok">keccak256(key)[12:] = <a href="/scan/' + esc(x.addr) + '">' + esc(F.short(x.addr, 6)) + '</a> ✓ · block ' + esc(F.int(x.block)) + ' · <a href="' + SX.explorer('tx', x.tx) + '" target="_blank" rel="noopener">tx</a></span>'
        : '<code class="hl__code">waiting for the next signed transaction…</code>') +
        '<form class="hl__form" data-mini-scan autocomplete="off"><input class="inp" name="a" placeholder="0x… paste any wallet" spellcheck="false" aria-label="Wallet address to scan"><button class="btn btn--sm btn--pri" type="submit">Scan</button></form>';
    }
    if (k === 'radar') {
      const h = S.hot, known = h && h.pct != null && h.n > 0;
      return hd('Hottest Pons token by 24h volume, read now') + (h
        ? '<div class="hl__big"><div class="donut"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="50" stroke="#1E1B17" stroke-width="12" fill="none"/><circle cx="60" cy="60" r="50" stroke="url(#mrG)" stroke-width="12" fill="none" stroke-linecap="round" pathLength="100" stroke-dasharray="' + (known ? Math.max(0, Math.min(100, h.pct)).toFixed(1) : 0) + ' 100" transform="rotate(-90 60 60)"/></svg><div class="donut__c"><b class="num">' + (known ? Math.round(h.pct) + '%' : 'n/a') + '</b></div></div>' +
          '<div class="hl__t"><span><b>$' + esc(h.sym) + '</b> · mcap ' + esc(F.usd(h.mcap)) + '</span><span>' + (known ? esc(F.pctU(h.pct)) + ' of the supply sits in wallets whose public key is already on-chain.' : 'Holders could not be read right now, so exposure is unknown (not zero).') + '</span><span class="dim">' + (h.total ? esc(h.n + ' of ' + h.total) + ' top holders read on-chain' : '') + '</span></div></div>'
        : '<code class="hl__code">reading the top token…</code>');
    }
    if (k === 'bind') {
      const okB = S.stats && S.stats.bindings >= OWN_MIN.binds;
      return hd('The message you sign, with the live block') + '<pre class="hl__pre">SPYNX Q-Bind v1\nwallet: 0x&lt;you&gt;\nchain: 4663\npq-alg: ML-DSA-65\npq-pubkey-sha3-256: 0x&lt;made in your browser&gt;\nrobinhood-block: <span class="cy" data-pv-block>' + esc(S.block ? S.block + ' ' + (S.blockHash || '').slice(0, 18) + '…' : '…') + '</span>\nissued: <span data-pv-now>' + esc(new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')) + '</span></pre>' +
        (okB ? '<span class="hl__ok">' + esc(F.int(S.stats.bindings)) + ' bindings in the public registry</span>' : '');
    }
    if (k === 'feed') {
      const it = S.launches.slice(0, 5);
      return hd('Newest Pons launches · ' + (S.launches1h != null ? S.launches1h + ' in the last hour' : 'live')) + (it.length
        ? it.map((x) => '<a class="hl__row" href="/radar/' + esc(x.ca) + '">' + tokImg(x) + '<b>$' + esc(x.symbol || '—') + ' <span class="dim">' + esc(x.name || '') + '</span></b><span>' + esc(F.usd(x.mcapUsd)) + '</span><span class="dim">' + esc(F.ago(x.createdAt)) + '</span></a>').join('')
        : '<code class="hl__code">loading the feed…</code>');
    }
    if (k === 'seed') {
      const p = S.pulse, c = S.pulseCheck;
      return hd('Latest pulse') + (p
        ? '<code class="hl__code">#' + esc(p.n) + ' · ' + esc(p.seed) + '</code><span class="hl__ok">' + esc(String(p.hour || '').replace('T', ' ').replace(/:00Z$/, ' UTC')) + ' · block ' + esc(F.int(p.block)) + (c ? ' · ' + (c.seedMatch ? 'seed recomputed here ✓' : 'seed mismatch ✗') + ' · ' + (c.sigValid ? 'engine signature ✓' : 'signature ✗') : '') + '</span>'
        : '<code class="hl__code">loading the latest pulse…</code>');
    }
    return '';
  }
  const SRC = { scan: 'Robinhood Chain RPC · key rebuilt in this tab', radar: 'Blockscout (your browser) + SPYNX engine', bind: 'registry: /registry', feed: 'Pons launch API', seed: 'LfD QRNG, OTH Regensburg · signed by the engine' };
  function panel(k, from) {
    const box = $('[data-hsp]'), d = HS[k]; if (!box || !d) return;
    const first = openKey !== k || box.hidden;
    openKey = k;
    if (first) {
      if (from) opener = from;
      const img = $('[data-hsp-img]', box); img.src = d.art; img.style.objectPosition = d.pos;
      $('[data-hsp-n]', box).textContent = d.n; $('[data-hsp-k]', box).textContent = 'Live';
      $('[data-hsp-t]', box).textContent = d.t; $('[data-hsp-p]', box).textContent = d.p;
      const go = $('[data-hsp-go]', box);
      go.href = k === 'radar' && S.hot ? SX.tokHref(S.hot.ca) : d.go;
      box.hidden = false; document.body.classList.add('hsp-open');
      setTimeout(() => { const b = $('.hsp__box', box); if (b) b.focus({ preventScroll: true }); }, 30);
    }
    const lv = $('[data-hsp-live]', box);
    const active = document.activeElement && lv.contains(document.activeElement);
    if (!active) lv.innerHTML = live(k);
    $('[data-hsp-src]', box).textContent = k === 'feed' && S.feedTs ? 'Pons · updated ' + F.utc(S.feedTs) : SRC[k];
  }
  function closePanel() {
    const box = $('[data-hsp]'); if (!box || box.hidden) return;
    box.hidden = true; openKey = null; document.body.classList.remove('hsp-open');
    if (opener && opener.focus) opener.focus({ preventScroll: true });
  }

  function wire() {
    document.addEventListener('submit', (e) => {
      const ms = e.target.closest('[data-mini-scan]'); if (!ms) return;
      e.preventDefault();
      const i = ms.querySelector('input'); const a = SX.extractAddr(i.value);
      if (!a) { i.classList.add('is-bad'); i.focus(); setTimeout(() => i.classList.remove('is-bad'), 1600); return; }
      location.href = '/scan/' + a;
    });
    document.addEventListener('click', (e) => {
      const hs = e.target.closest('[data-hs]');
      if (hs) { e.preventDefault(); panel(hs.dataset.hs, hs); return; }
      if (e.target.closest('[data-hsp-close]')) { closePanel(); return; }
      const tr = e.target.closest('tr[data-href]'); if (tr && !e.target.closest('a,button')) location.href = tr.dataset.href;
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && openKey) { e.stopPropagation(); closePanel(); } }, true);
  }

  SX.ready(() => {
    paintCA(); SX.on('config', paintCA);
    wire(); rail();
    engine(); stats(); seed(); feed();
    blockLoop(); paintBind();
    exampleScan();
    setInterval(() => { if (document.visibilityState === 'visible') feed(); }, 15000);
    setInterval(() => { if (document.visibilityState === 'visible') { stats(); seed(); } }, 30000);
    setInterval(() => { if (document.visibilityState === 'visible') engine(); }, 60000);
    setInterval(paintBind, 1000);
    SX.motion();
  });
})();
