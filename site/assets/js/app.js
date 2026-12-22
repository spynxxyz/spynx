/* SPYNX terminal shell: router (/app#pane, /scan/<a>, /radar/<ca>), connect screen, wallet card with an always-visible
   LOG OUT, status bar (engine health + signer + RPC latency), shared watchlist store and pane helpers. Panes live in
   app-*.js and register on window.SXApp.panes. Needs core.js, chain.js, wallet.js. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, C = SX.chain, W = window.SW;
  const A = window.SXApp = { panes: {}, cur: null, arg: null, signer: null };
  const pane = $('#pane');
  const META = {
    connect: ['Connect', 'Start', 'Connect a wallet to see your own Q-Grade, or check any address without connecting.'],
    overview: ['Overview', 'Your wallet', 'Your wallet across Robinhood Chain, Ethereum, Arbitrum and Base: Q-Grade, value at risk, tokens and the public key your signatures already published.'],
    scan: ['Q-Scan', 'Any address', 'Paste any wallet. SPYNX reads four chains, finds a transaction it signed and rebuilds its public key, right here in your browser.'],
    radar: ['Token Radar', 'Any token', 'Paste any Robinhood Chain token. Pons settings are read live, holders are labelled and checked for exposed keys.'],
    feed: ['Launch Feed', 'Pons · live', 'Every new Pons launch on Robinhood Chain, refreshed on its own. New rows flash in. Click a row for its Radar.'],
    watch: ['Watchlist', 'Alerts', 'Star tokens and wallets. Alerts fire as browser notifications while this tab is open, and nowhere else.'],
    bind: ['Q-Bind', 'Post-quantum', 'Bind an ML-DSA-65 key (NIST FIPS 204) to your wallet with two signatures. Every step is explained before you sign.'],
    seed: ['Q-Seed · Fair Pick', 'Randomness', 'An hourly pulse from a quantum random number generator, chained to Robinhood Chain block hashes and signed. Draw winners anyone can recompute.'],
    token: ['$SPYNX', 'Token', 'The $SPYNX market panel: chart, trades tape, buy and sell pressure, holders and their exposure.'],
  };
  const NAMES = Object.keys(META);

  /* ───────── pane context: timers and listeners that die with the pane ───────── */
  function ctx() {
    const offs = []; let alive = true;
    return {
      alive: () => alive,
      every(ms, fn, now) { const id = setInterval(() => { if (alive && document.visibilityState === 'visible') fn(); }, ms); offs.push(() => clearInterval(id)); if (now) fn(); return id; },
      later(ms, fn) { const id = setTimeout(() => { if (alive) fn(); }, ms); offs.push(() => clearTimeout(id)); return id; },
      on(type, fn) { offs.push(SX.on(type, (d) => { if (alive) fn(d); })); },
      dom(el, type, fn, o) { el.addEventListener(type, fn, o); offs.push(() => el.removeEventListener(type, fn, o)); },
      add(fn) { offs.push(fn); },
      kill() { alive = false; offs.splice(0).forEach((f) => { try { f(); } catch (e) {} }); },
    };
  }
  let cx = null;

  /* ───────── router ───────── */
  A.fromPath = () => {
    const p = location.pathname.replace(/\.html$/, '').replace(/\/+$/, '');
    let m;
    if ((m = p.match(/^\/(scan|radar)\/([^/]+)$/))) return show(m[1], decodeURIComponent(m[2]));
    const h = decodeURIComponent(location.hash.slice(1)).split('/');
    let name = h[0];
    if (!NAMES.includes(name)) name = W.connected() ? 'overview' : 'connect';
    show(name, h[1] || '');
  };
  A.go = (name, arg) => {
    const url = (name === 'scan' || name === 'radar') && arg ? '/' + name + '/' + arg : '/app#' + name;
    if (location.pathname + location.hash !== url) history.pushState({}, '', url);
    A.fromPath();
  };
  function show(name, arg) {
    if (name === 'overview' && !W.connected()) name = 'connect';
    if (name === 'connect' && W.connected()) name = 'overview';
    if (A.cur === name && A.arg === arg && pane.firstChild) return;
    if (cx) cx.kill();
    cx = ctx();
    A.cur = name; A.arg = arg;
    document.body.dataset.pane = name;
    const [t, crumb, desc] = META[name];
    $('[data-title]').textContent = t; $('[data-crumb]').textContent = crumb; $('[data-desc]').textContent = desc;
    $('[data-stage-r]').innerHTML = '';
    document.title = t + ' · SPYNX Terminal';
    $$('.rail__a[data-pane]').forEach((a) => a.classList.toggle('is-on', a.dataset.pane === name || (name === 'connect' && a.dataset.pane === 'overview')));
    const on = $('.rail__a.is-on'); if (on && matchMedia('(max-width: 980px)').matches) on.scrollIntoView({ inline: 'center', block: 'nearest' });
    pane.innerHTML = '';
    const P = A.panes[name];
    if (P) { try { P(pane, arg, cx); } catch (e) { console.error(e); SX.fail(pane, e, () => { A.cur = null; A.fromPath(); }); } }
    SX.nav();
    const g = SX.gsap();
    if (g) g.fromTo(pane, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: .45, ease: 'power3.out', clearProps: 'transform' });
    if (window.scrollY > 200) window.scrollTo({ top: 0 });
  }
  A.headR = (html) => { const r = $('[data-stage-r]'); r.innerHTML = html; return r; };

  // in-app links: no page reload between panes
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    const a = e.target.closest('a[href]');
    const tr = !a && e.target.closest('tr[data-href]');
    const href = a ? a.getAttribute('href') : tr && !e.target.closest('button,a,input,label') ? tr.dataset.href : null;
    if (!href || (a && a.target === '_blank')) return;
    if (/^\/(scan|radar)\/0x[0-9a-fA-F]{40}$/.test(href) || /^\/app(#|$)/.test(href)) {
      e.preventDefault(); history.pushState({}, '', href); A.fromPath();
    }
  });
  addEventListener('popstate', A.fromPath);
  addEventListener('hashchange', A.fromPath);

  /* ───────── shared bits ───────── */
  A.status = (s) => '<span class="chip ' + (s === 'EXPOSED' ? 'chip--exposed' : s === 'SEALED' ? 'chip--sealed' : s === 'CONTRACT' ? 'chip--contract' : s === 'BURN' ? 'chip--mute' : 'chip--mute') + '"><i></i>' + esc(s || 'UNKNOWN') + '</span>';
  /* honest partial answers: the engine lists what it could not read (unread, errors[]); show it with a retry, never a silent gap */
  A.partial = (r, unread, what) => {
    const errs = ((r && r.errors) || []).filter(Boolean);
    if (!r || (!r.partial && !unread && !errs.length)) return '';
    return '<div class="partial" role="status">' + SX.icon('alert') + '<div class="partial__t"><b>Partial' + (unread ? ' · ' + F.int(unread) + ' ' + esc(what || 'unread') : '') + '</b>' +
      (errs.length ? '<span>' + errs.slice(0, 3).map(esc).join(' · ') + '</span>' : '<span>Some sources did not answer. Numbers marked — are unknown, not zero.</span>') +
      '</div><button class="btn btn--sm btn--ghost" type="button" data-partial-retry>' + SX.icon('refresh') + 'Retry</button></div>';
  };
  A.grade = (g, cls) => '<span class="qg qg--' + esc(g || 'X') + ' ' + (cls || '') + '" title="Q-Grade ' + esc(g || '—') + '">' + esc(g || '—') + '</span>';
  A.exBadge = (d) => (SX.isExample(d) ? '<span class="ex">EXAMPLE</span>' : '');
  A.ago = (t) => '<span title="' + esc(F.iso(t)) + '">' + esc(F.ago(t)) + '</span>';
  A.identicon = (addr) => {
    const h = String(addr || '').toLowerCase().replace(/^0x/, '');
    const a = parseInt(h.slice(0, 6) || '0', 16) % 360, b = parseInt(h.slice(6, 12) || '0', 16) % 360;
    let cells = '';
    for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
      if (parseInt(h[(y * 3 + x) % 40] || '0', 16) % 2) { cells += '<rect x="' + (x * 6 + 1) + '" y="' + (y * 6 + 1) + '" width="6" height="6"/>'; if (x < 2) cells += '<rect x="' + ((4 - x) * 6 + 1) + '" y="' + (y * 6 + 1) + '" width="6" height="6"/>'; }
    }
    return '<svg viewBox="0 0 32 32" width="38" height="38"><defs><linearGradient id="ig' + h.slice(0, 6) + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + a + ' 70% 62%)"/><stop offset="1" stop-color="hsl(' + b + ' 80% 58%)"/></linearGradient></defs><rect width="32" height="32" fill="#0F121A"/><g fill="url(#ig' + h.slice(0, 6) + ')" opacity=".9">' + cells + '</g></svg>';
  };
  // Blockscout from the browser with a timeout that never throws (fallback lists for the engine)
  A.bsList = async (chain, path, ms = 4500) => {
    try { return await Promise.race([C.bs(chain, path, { ttl: 60000, timeout: ms }), SX.sleep(ms).then(() => null)]); } catch (e) { return null; }
  };
  A.log = (el) => {
    const t0 = performance.now();
    return (html, cls) => {
      const d = document.createElement('div'); d.className = 'log__ln is-new' + (cls ? ' ' + cls : '');
      d.innerHTML = '<span class="k">' + ((performance.now() - t0) / 1000).toFixed(2).padStart(5, ' ') + 's</span> ' + html;
      el.appendChild(d); while (el.children.length > 7) el.firstElementChild.remove();
      return d;
    };
  };
  A.download = (name, text, type = 'application/json') => {
    const u = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 4000);
  };
  // recent addresses / tokens (localStorage), shown as one-click chips
  A.recent = (kind, add) => {
    const k = 'sx:recent:' + kind; let l = [];
    try { l = JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) {}
    if (add) { l = [add.toLowerCase()].concat(l.filter((x) => x !== add.toLowerCase())).slice(0, 6); try { localStorage.setItem(k, JSON.stringify(l)); } catch (e) {} }
    return l;
  };

  /* ───────── watchlist store (localStorage) ───────── */
  const WK = 'sx:watch';
  const WL = A.watch = {
    all() { try { return JSON.parse(localStorage.getItem(WK) || '[]'); } catch (e) { return []; } },
    save(l) { try { localStorage.setItem(WK, JSON.stringify(l)); } catch (e) {} paintWatchN(); SX.emit('watch', l); },
    has(id) { id = String(id).toLowerCase(); return WL.all().some((x) => x.id === id); },
    get(id) { id = String(id).toLowerCase(); return WL.all().find((x) => x.id === id); },
    toggle(item) {
      const id = String(item.id).toLowerCase(); let l = WL.all();
      if (l.some((x) => x.id === id)) { l = l.filter((x) => x.id !== id); WL.save(l); SX.toast('Removed from your watchlist'); return false; }
      if (l.length >= 30) { SX.toast('Watchlist is full (30). Remove one first.'); return false; }
      l.unshift(Object.assign({ added: Math.floor(Date.now() / 1000), rules: item.kind === 'token' ? { pct: 10, vol: 3 } : { tx: true } }, item, { id }));
      WL.save(l); SX.toast('Watching ' + (item.kind === 'token' ? '$' + (item.sym || '') : F.short(id)) + '. Alerts run while this tab is open.');
      return true;
    },
    update(id, patch) { const l = WL.all(); const x = l.find((y) => y.id === String(id).toLowerCase()); if (x) { Object.assign(x, patch); WL.save(l); } },
  };
  A.star = (item) => '<button class="star' + (WL.has(item.id) ? ' is-on' : '') + '" type="button" data-star="' + esc(JSON.stringify(item)) + '" aria-label="Watch" title="Watch (alerts while this tab is open)">' + SX.icon('star') + '</button>';
  A.watchBtn = (item) => '<button class="btn btn--sm wbtn' + (WL.has(item.id) ? ' is-on' : '') + '" type="button" data-star="' + esc(JSON.stringify(item)) + '">' + SX.icon('star') + '<span>Watch</span></button>';
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-star]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    let it; try { it = JSON.parse(b.dataset.star); } catch (x) { return; }
    const on = WL.toggle(it);
    $$('[data-star]').forEach((s) => { try { if (JSON.parse(s.dataset.star).id.toLowerCase() === it.id.toLowerCase()) s.classList.toggle('is-on', on); } catch (x) {} });
  });
  function paintWatchN() { const n = WL.all().length, el = $('[data-watch-n]'); if (el) { el.hidden = !n; el.textContent = n; } }

  /* ───────── wallet card + nav wallet button (LOG OUT always visible while connected) ───────── */
  function paintWho() {
    const box = $('[data-who]'); if (!box) return;
    if (W.connected()) {
      box.innerHTML = '<div class="who__on"><div class="who__av">' + A.identicon(W.addr) + '</div><div class="who__a"><b title="' + esc(W.addr) + '">' + esc(F.short(W.addr, 5)) + '</b><span>' + (W.onChain() ? '<i class="ldot"></i>Robinhood Chain' : '<i class="ldot is-w"></i>Other network') + '</span></div>' +
        '<div class="who__acts"><button class="btn btn--sm" type="button" data-copy="' + esc(W.addr) + '">' + SX.icon('copy') + '<span class="copy__t">Copy</span></button><button class="btn btn--sm btn--red" type="button" data-logout>' + SX.icon('logout') + 'Log out</button></div></div>';
    } else {
      box.innerHTML = '<div class="who__off"><span class="lbl">Not connected</span><button class="btn btn--q btn--sm who__btn" type="button" data-wallet data-label="Connect wallet">' + SX.icon('wallet') + '<span class="connect__t">Connect wallet</span></button></div>';
    }
    let nw = $('.navw');
    if (!nw) { nw = document.createElement('div'); nw.className = 'navw'; const r = $('.nav__right'), bur = $('.burger'); if (r) r.insertBefore(nw, bur); }
    nw.innerHTML = W.connected()
      ? '<button class="btn btn--sm" type="button" data-wallet title="Wallet">' + A.identicon(W.addr).replace('width="38" height="38"', 'width="16" height="16"') + '<span class="connect__t">' + esc(F.short(W.addr)) + '</span></button><button class="btn btn--sm btn--red" type="button" data-logout aria-label="Log out">' + SX.icon('logout') + '<span>Log out</span></button>'
      : '<button class="btn btn--q btn--sm" type="button" data-wallet data-label="Connect"><span class="connect__t">Connect</span></button>';
    W.paint();
  }

  /* ───────── connect screen ───────── */
  A.panes.connect = (el, arg, c) => {
    el.innerHTML = '<div class="gate">' +
      '<div class="pnl pnl--br gate__main"><img class="gate__cat" src="/assets/img/spynx-bust-640.webp?v=1e254c0cbc" alt="" width="300" height="300" loading="lazy">' +
        '<span class="eyebrow"><b>Step 1</b> connect</span><h2>See your own <em class="qtext">Q-Grade</em>.</h2>' +
        '<div class="gate__pts">' +
          '<div class="gate__pt"><i>01</i><span>Your wallet shares its public address. <b>No signature, no transaction, no gas.</b></span></div>' +
          '<div class="gate__pt"><i>02</i><span>SPYNX asks to switch to Robinhood Chain (4663). You can say no and still read everything.</span></div>' +
          '<div class="gate__pt"><i>03</i><span>The only signature SPYNX ever asks for is the Q-Bind message, and only when you start it.</span></div>' +
        '</div><div class="wl" data-wl></div><div data-wmsg></div>' +
        '<p class="note">SPYNX never asks for a seed phrase or a private key. LOG OUT stays visible at the top while you are connected.</p></div>' +
      '<div class="gate__side">' +
        '<div class="pnl"><div class="pnl__hd"><h3>Check another address</h3><span class="sp"></span><span class="pnl__meta">no wallet needed</span></div><div class="pnl__bd">' +
          '<form class="qbar" data-other><input class="inp" name="a" placeholder="0x… wallet or token" spellcheck="false" autocomplete="off" aria-label="Address"><button class="btn btn--pri" type="submit">' + SX.icon('scan') + 'Scan</button></form>' +
          '<p class="hint" style="margin-top:12px">A wallet opens in Q-Scan, a token contract opens in Token Radar. Or press <kbd data-modkey>⌘K</kbd> anywhere.</p></div></div>' +
        '<div class="pnl"><div class="pnl__hd"><i class="ldot"></i><h3>Newest Pons launches</h3><span class="sp"></span><a class="lnk" href="/app#feed">Open feed →</a></div><div class="pnl__bd pnl__bd--flush" data-mini>' + SX.skel(5, [40, 120, 60, 60]) + '</div></div>' +
      '</div></div>';
    const wl = $('[data-wl]', el), wm = $('[data-wmsg]', el);
    const draw = () => {
      const opts = W.options();
      wl.innerHTML = opts.map((o, i) => {
        const st = o.detected ? '<span class="wl__s is-det">Detected</span>' : (W.isMobile && o.known && o.known.deep ? '<span class="wl__s is-inst">Open app</span>' : o.known ? '<span class="wl__s is-inst">Install</span>' : '<span class="wl__s">None found</span>');
        return '<button class="wl__i" type="button" data-w="' + i + '">' + W.iconImg(o) + '<span class="wl__n">' + esc(o.name) + '</span>' + st + '</button>';
      }).join('');
    };
    draw(); c.later(500, draw);
    c.dom(wl, 'click', async (e) => {
      const b = e.target.closest('[data-w]'); if (!b) return;
      const o = W.options()[+b.dataset.w]; if (!o) return;
      if (!o.provider) {
        if (W.isMobile && o.known && o.known.deep) { location.href = o.known.deep; return; }
        if (o.known) { window.open(o.known.install, '_blank', 'noopener'); return; }
        wm.innerHTML = '<div class="wmsg is-err">No browser wallet was found. Install one, or open this page inside your wallet app.</div>'; return;
      }
      wm.innerHTML = '<div class="wmsg">Approve the connection in ' + esc(o.name) + '…</div>';
      try {
        const ok = await W.connectWith(o);
        SX.toast(ok ? 'Connected ' + F.short(W.addr) + ' on Robinhood Chain' : 'Connected ' + F.short(W.addr) + '. Switch to Robinhood Chain when you are ready.');
      } catch (er) {
        const rej = er && (er.code === 4001 || /reject|denied|cancel/i.test(er.message || ''));
        wm.innerHTML = '<div class="wmsg is-err">' + esc(rej ? 'You cancelled in your wallet. Nothing was shared.' : (er && er.message) || 'Something went wrong.') + '</div>';
      }
    });
    const f = $('[data-other]', el);
    c.dom(f, 'submit', (e) => {
      e.preventDefault(); const i = f.elements.a; const a = SX.extractAddr(i.value);
      if (!a) { i.classList.add('is-bad'); i.focus(); setTimeout(() => i.classList.remove('is-bad'), 1500); return; }
      SX.route(a);
    });
    const mini = $('[data-mini]', el);
    const pull = async () => {
      try {
        const d = await SX.api('/api/feed?sort=new&limit=40', { ttl: 10000 });
        mini.innerHTML = '<div class="tbl-wrap"><table class="tbl"><tbody>' + (d.items || []).slice(0, 6).map((x) => '<tr class="is-click" data-href="/radar/' + esc(x.ca) + '"><td>' + esc(F.ago(x.createdAt)) + '</td><td class="t-l"><div class="tok">' + SX.art(x.artwork, x.symbol) + '<div><b>' + esc(x.name) + '</b><span>$' + esc(x.symbol) + '</span></div></div></td><td class="r">' + esc(F.usd(x.mcapUsd)) + '</td><td class="r">' + esc(F.int(x.trades)) + ' tx</td></tr>').join('') + '</tbody></table></div>';
      } catch (e) { SX.fail(mini, e, pull); }
    };
    c.every(15000, pull, true);
  };

  /* ───────── status bar: engine health, signer, RPC latency ───────── */
  async function health() {
    const e = $('[data-sb-engine]'), d = $('[data-sb-dot]'), s = $('[data-sb-signer]');
    try {
      const t0 = performance.now();
      const h = await SX.api('/api/health', { ttl: 50000 });
      A.signer = String(h.signer || '').toLowerCase() || null;
      e.textContent = (h.ok ? 'online' : 'degraded') + ' · v' + (h.version || '1') + ' · ' + Math.round(performance.now() - t0) + ' ms';
      d.className = 'ldot' + (h.ok ? '' : ' is-w');
      if (A.signer) s.innerHTML = '<a href="' + esc(SX.explorer('address', A.signer)) + '" target="_blank" rel="noopener" title="' + esc(A.signer) + '">' + esc(F.short(A.signer)) + '</a>';
      SX.emit('signer', A.signer);
    } catch (er) { e.textContent = 'not reachable · ' + (er.status || 'network'); d.className = 'ldot is-x'; }
  }
  async function rpcPing() {
    const el = $('[data-sb-rpc]');
    try { const t0 = performance.now(); await C.rpc('robinhood', 'eth_chainId'); el.textContent = new URL(C.CHAINS.robinhood.rpc[0]).host.replace('robinhood-rpc.', '') + ' · ' + Math.round(performance.now() - t0) + ' ms'; }
    catch (e) { el.textContent = 'all public nodes busy'; }
  }
  A.getSigner = async () => { if (A.signer) return A.signer; await health(); return A.signer; };

  SX.helpExtra = [['Feed: next / previous row', '<kbd>J</kbd> <kbd>K</kbd>'], ['Feed: open Radar for the row', '<kbd>↵</kbd>'], ['Feed: watch the row', '<kbd>S</kbd>']];

  SX.ready(() => {
    paintWho(); paintWatchN();
    SX.on('wallet', (d) => {
      paintWho();
      if (d.type === 'connect' && A.cur === 'connect') A.go('overview');
      else if (d.type === 'logout' && (A.cur === 'overview')) A.go('connect');
      else if (d.type === 'restore' || d.type === 'account') { if (A.cur === 'connect' || A.cur === 'overview' || !A.cur) { A.cur = null; A.fromPath(); } else SX.emit('wallet-ready'); }
      if (d.type === 'account' || d.type === 'connect') SX.emit('wallet-ready');
    });
    $$('[data-help]').forEach((b) => b.addEventListener('click', () => SX.help()));
    $$('[data-density]').forEach((b) => b.addEventListener('click', () => SX.setDensity(b.dataset.density)));
    SX.setDensity(SX.density());
    const crb = $('[data-cr-block]');
    if (crb && C && C.subscribe) C.subscribe((h) => { if (h && h.block) crb.textContent = 'Block ' + F.int(h.block); });
    A.fromPath();
    health(); setInterval(() => { if (document.visibilityState === 'visible') health(); }, 60000);
    rpcPing(); setInterval(() => { if (document.visibilityState === 'visible') rpcPing(); }, 30000);
    if (A.startAlerts) A.startAlerts();
  });
})();
