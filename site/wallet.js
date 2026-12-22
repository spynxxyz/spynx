/* SPYNX wallet (window.SW): EIP-6963 discovery + local logos, connect = eth_requestAccounts ONLY (no signature at connect),
   then switch/add Robinhood Chain 0x1237 (RPC order publicnode, drpc, official last). LOG OUT always visible while connected.
   Handles accountsChanged / chainChanged / disconnect and restores quietly after a reload (eth_accounts, no prompt).
   The only signature SPYNX ever asks for is the Q-Bind message, started by the user, explained before. Never a seed phrase
   or a private key. Needs core.js (window.SX). */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt;
  const CHAIN = 4663, CHAIN_HEX = '0x1237', SKEY = 'sx:wallet';
  const site = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'spynx.xyz' : location.host;
  const here = encodeURIComponent('https://' + site + location.pathname);
  const KNOWN = [
    { id: 'metamask', name: 'MetaMask', icon: '/assets/wallets/metamask.svg?v=28b6606ba3', rdns: ['io.metamask', 'io.metamask.flask'], flag: 'isMetaMask', install: 'https://metamask.io/download/', deep: 'https://metamask.app.link/dapp/' + site + location.pathname },
    { id: 'rabby', name: 'Rabby', icon: '/assets/wallets/rabby.svg?v=42fc0a248f', rdns: ['io.rabby'], flag: 'isRabby', install: 'https://rabby.io/' },
    { id: 'coinbase', name: 'Coinbase Wallet', icon: '/assets/wallets/coinbase.svg?v=fc3e660968', rdns: ['com.coinbase.wallet'], flag: 'isCoinbaseWallet', install: 'https://www.coinbase.com/wallet/downloads', deep: 'https://go.cb-w.com/dapp?cb_url=' + here },
    { id: 'okx', name: 'OKX Wallet', icon: '/assets/wallets/okx.svg?v=c5bd33dee2', rdns: ['com.okex.wallet'], flag: 'isOkxWallet', install: 'https://www.okx.com/web3', deep: 'okx://wallet/dapp/url?dappUrl=' + here },
    { id: 'trust', name: 'Trust Wallet', icon: '/assets/wallets/trust.svg?v=3eebe435fc', rdns: ['com.trustwallet.app'], flag: 'isTrust', install: 'https://trustwallet.com/download', deep: 'https://link.trustwallet.com/open_url?coin_id=60&url=' + here },
    { id: 'rainbow', name: 'Rainbow', icon: '/assets/wallets/rainbow.svg?v=fcf51edf11', rdns: ['me.rainbow'], flag: 'isRainbow', install: 'https://rainbow.me/download', deep: 'https://rnbwapp.com/dapp?url=' + here },
  ];
  const OTHER = '<svg viewBox="0 0 30 30" width="30" height="30"><rect width="30" height="30" rx="7" fill="#131722"/><path d="M8 11h14v9H8z" fill="none" stroke="#8F7CFF" stroke-width="1.5"/><path d="M8 13.5h14M18 16.5h2" stroke="#3EE6F0" stroke-width="1.5"/></svg>';
  const CHAIN_PARAMS = { chainId: CHAIN_HEX, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: ['https://robinhood-rpc.publicnode.com', 'https://robinhood.drpc.org', 'https://rpc.mainnet.chain.robinhood.com'], blockExplorerUrls: ['https://robinhoodchain.blockscout.com'] };
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const found = new Map();
  addEventListener('eip6963:announceProvider', (e) => { const d = e.detail; if (d && d.info && d.provider) found.set(d.info.rdns || d.info.uuid, d); });
  const ask = () => dispatchEvent(new Event('eip6963:requestProvider'));
  ask();

  const W = window.SW = { addr: null, provider: null, wallet: null, chainId: null, CHAIN, CHAIN_HEX };
  const emit = (t) => { SX.emit('wallet', { type: t, W }); paint(); };
  W.connected = () => !!(W.addr && W.provider);
  W.onChain = () => W.chainId != null && Number(W.chainId) === CHAIN;

  W.options = () => {
    ask();
    const out = [], used = new Set();
    for (const [rdns, d] of found) {
      const k = KNOWN.find((w) => w.rdns.includes(rdns));
      out.push({ key: rdns, name: d.info.name || (k && k.name) || 'Wallet', icon: d.info.icon || (k && k.icon), provider: d.provider, detected: true, known: k });
      if (k) used.add(k.id);
    }
    const legacy = window.ethereum;
    if (!found.size && legacy) {
      const k = KNOWN.find((w) => legacy[w.flag]);
      out.push({ key: 'injected', name: k ? k.name : 'Browser wallet', icon: k ? k.icon : null, provider: legacy, detected: true, known: k });
      if (k) used.add(k.id);
    }
    for (const k of KNOWN) if (!used.has(k.id)) out.push({ key: k.id, name: k.name, icon: k.icon, provider: null, detected: false, known: k });
    if (!out.some((o) => o.detected)) out.push({ key: 'other', name: 'Other browser wallet', icon: null, provider: null, detected: false, known: null });
    return out;
  };

  W.switchChain = async () => {
    const p = W.provider; if (!p) return false;
    if (W.onChain()) return true;
    try { await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_HEX }] }); }
    catch (e) {
      if (e && e.code === 4001) return false;
      try { await p.request({ method: 'wallet_addEthereumChain', params: [CHAIN_PARAMS] }); } catch (e2) { return false; }
    }
    try { W.chainId = await p.request({ method: 'eth_chainId' }); } catch (e) { W.chainId = CHAIN_HEX; }
    emit('chain');
    return W.onChain();
  };

  function bind(p) {
    if (!p || p._sxBound || !p.on) return; p._sxBound = true;
    p.on('accountsChanged', (a) => {
      if (W.provider !== p) return;
      if (!a || !a.length || !SX.isAddr(a[0])) { W.logout(true); return; }
      const n = a[0].toLowerCase();
      if (n === W.addr) return;
      W.addr = n; save(); emit('account');
      SX.toast('Wallet account changed to ' + F.short(n) + '. Data reloaded.');
    });
    p.on('chainChanged', (c) => { if (W.provider !== p) return; W.chainId = c; emit('chain'); });
    p.on('disconnect', (err) => { if (W.provider !== p) return; if (err && err.code === 1013) return; W.logout(true); });
  }
  function save() { try { localStorage.setItem(SKEY, JSON.stringify({ addr: W.addr, wallet: W.wallet && { key: W.wallet.key, name: W.wallet.name } })); } catch (e) {} }

  async function attach(opt) {
    if (!opt.provider) throw Object.assign(new Error('This wallet is not installed in this browser.'), { code: 'NOWALLET' });
    const a = await opt.provider.request({ method: 'eth_requestAccounts' });
    if (!a || !a.length || !SX.isAddr(a[0])) throw new Error('The wallet did not share an address.');
    W.provider = opt.provider; W.addr = a[0].toLowerCase(); W.wallet = { key: opt.key, name: opt.name, icon: opt.icon };
    try { W.chainId = await opt.provider.request({ method: 'eth_chainId' }); } catch (e) { W.chainId = null; }
    bind(opt.provider); save(); emit('connect');
  }
  // EIP-191 personal_sign of a UTF-8 message. Only called by Q-Bind after the user pressed its SIGN button.
  W.sign = async (message) => {
    const hex = '0x' + [...new TextEncoder().encode(message)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return W.provider.request({ method: 'personal_sign', params: [hex, W.addr] });
  };

  W.logout = async (silent) => {
    const p = W.provider;
    if (p && !silent) { try { await p.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }); } catch (e) {} }
    W.addr = null; W.provider = null; W.wallet = null; W.chainId = null;
    try { localStorage.removeItem(SKEY); } catch (e) {}
    emit('logout');
  };

  // after a reload: re-attach quietly (eth_accounts never opens a prompt)
  W.restore = async () => {
    let s = null; try { s = JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) {}
    if (!s || !s.addr) { emit('restore'); return; }
    ask(); await SX.sleep(350);
    const opts = W.options();
    const opt = opts.find((o) => o.detected && s.wallet && o.key === s.wallet.key) || opts.find((o) => o.detected);
    if (opt) {
      try {
        const a = await opt.provider.request({ method: 'eth_accounts' });
        const list = (a || []).map((x) => x.toLowerCase());
        if (list.length) {
          W.provider = opt.provider; W.addr = list.includes(s.addr) ? s.addr : list[0]; W.wallet = { key: opt.key, name: opt.name, icon: opt.icon };
          bind(opt.provider); W.chainId = await opt.provider.request({ method: 'eth_chainId' }).catch(() => null); save();
        } else { try { localStorage.removeItem(SKEY); } catch (e) {} }
      } catch (e) {}
    }
    emit('restore');
  };

  /* ───────── connect modal ───────── */
  let dlg = null;
  const iconImg = (o) => (o.icon ? '<img src="' + esc(o.icon) + '" alt="" width="30" height="30">' : OTHER);
  function steps(n) {
    const L = ['Share your address', 'Switch to Robinhood Chain'];
    return '<div class="wsteps">' + L.map((t, i) => '<div class="wstep ' + (i < n ? 'is-ok' : i === n ? 'is-on' : '') + '"><i>' + (i < n ? '✓' : i + 1) + '</i>' + t + '</div>').join('') + '</div>';
  }
  function listView(msg, err) {
    const opts = W.options();
    return steps(0) + '<div class="wl">' + opts.map((o, i) => {
      const st = o.detected ? '<span class="wl__s is-det">Detected</span>' : (mobile && o.known && o.known.deep ? '<span class="wl__s is-inst">Open app</span>' : o.known ? '<span class="wl__s is-inst">Install</span>' : '<span class="wl__s">None found</span>');
      return '<button class="wl__i" type="button" data-w="' + i + '">' + iconImg(o) + '<span class="wl__n">' + esc(o.name) + '</span>' + st + '</button>';
    }).join('') + '</div>' + (msg ? '<div class="wmsg' + (err ? ' is-err' : '') + '">' + esc(msg) + '</div>' : '') +
      '<p class="note" style="margin:14px 0 0">Connecting only shares your public address. No signature, no transaction, no gas. SPYNX never asks for a seed phrase or a private key.</p>';
  }
  const setBody = (html) => { if (dlg) dlg.body.innerHTML = html; };
  W.open = () => {
    if (W.connected()) return W.panel();
    if (dlg) dlg.close();
    dlg = SX.dialog({ title: 'Connect a wallet', body: listView(), onClose: () => { dlg = null; } });
    wireList();
  };
  function wireList() {
    if (!dlg) return;
    $$('[data-w]', dlg).forEach((b) => b.addEventListener('click', () => {
      const o = W.options()[+b.dataset.w];
      if (!o) return;
      if (!o.provider) {
        if (mobile && o.known && o.known.deep) { location.href = o.known.deep; return; }
        if (o.known) { window.open(o.known.install, '_blank', 'noopener'); return; }
        setBody(listView('No browser wallet was found. Install one, or open this page inside your wallet app.', true)); wireList(); return;
      }
      flow(o);
    }));
  }
  async function flow(o) {
    try {
      setBody(steps(0) + '<div class="wmsg">Approve the connection in ' + esc(o.name) + '…</div>');
      await attach(o);
      setBody(steps(1) + '<div class="wmsg">Switch to Robinhood Chain in your wallet…</div>');
      const ok = await W.switchChain();
      if (dlg) dlg.close();
      SX.toast(ok ? 'Connected ' + F.short(W.addr) + ' on Robinhood Chain' : 'Connected ' + F.short(W.addr) + '. Switch to Robinhood Chain when you are ready.');
    } catch (e) {
      const rej = e && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || ''));
      setBody(listView(rej ? 'You cancelled in your wallet. Nothing was shared.' : (e && e.message) || 'Something went wrong.', true)); wireList();
    }
  }
  // inline connect (terminal connect screen): same two steps as the dialog, errors are thrown to the caller
  W.connectWith = async (o) => { await attach(o); return W.switchChain(); };
  W.iconImg = iconImg;
  W.isMobile = mobile;
  W.panel = () => {
    const body = '<div class="kv">' +
      '<div><dt>Wallet</dt><dd>' + SX.addr(W.addr) + '</dd></div>' +
      '<div><dt>Connected with</dt><dd>' + esc((W.wallet && W.wallet.name) || 'Browser wallet') + '</dd></div>' +
      '<div><dt>Network</dt><dd>' + (W.onChain() ? '<span class="up">Robinhood Chain</span>' : '<span class="warn">Other network</span>') + '</dd></div></div>' +
      (!W.onChain() ? '<button class="btn btn--sm" data-sw style="width:100%;margin-top:14px">Switch to Robinhood Chain</button>' : '') +
      '<div style="display:flex;gap:8px;margin-top:16px"><a class="btn btn--sm" href="/app" style="flex:1">Terminal</a><button class="btn btn--sm btn--red" data-out style="flex:1">' + SX.icon('logout') + 'Log out</button></div>';
    const d = SX.dialog({ title: 'Your wallet', body });
    const out = $('[data-out]', d); if (out) out.addEventListener('click', () => { d.close(); W.logout(); });
    const sw = $('[data-sw]', d); if (sw) sw.addEventListener('click', async () => { await W.switchChain(); d.close(); W.panel(); });
  };

  /* ───────── paint: [data-wallet] buttons, [data-logout], wrong-network bar ───────── */
  function paint() {
    // every page outside the terminal: wallet chip + LOG OUT in the nav while connected (the terminal draws its own, app.js)
    if (!document.body.classList.contains('pg-app')) {
      let nw = $('.navw');
      if (W.connected()) {
        if (!nw) { nw = document.createElement('div'); nw.className = 'navw navw--site'; const r = $('.nav__right'), bur = $('.burger'); if (r) r.insertBefore(nw, bur && bur.parentNode === r ? bur : null); }
        const sig = W.addr + '|' + W.onChain();
        if (nw.dataset.sig !== sig) {
          nw.dataset.sig = sig;
          nw.innerHTML = '<a class="btn btn--sm navw__me" href="/app#overview" title="' + esc(W.addr) + ' · your wallet in the terminal"><i class="ldot' + (W.onChain() ? '' : ' is-w') + '"></i><span class="connect__t">' + esc(F.short(W.addr)) + '</span></a>' +
            '<button class="btn btn--sm btn--red" type="button" data-logout aria-label="Log out">' + SX.icon('logout') + '<span>Log out</span></button>';
        }
      } else if (nw) nw.remove();
    }
    $$('[data-wallet]').forEach((b) => {
      const on = W.connected();
      b.classList.toggle('is-in', on);
      const t = $('.connect__t', b) || b;
      t.textContent = on ? F.short(W.addr) : (b.dataset.label || 'Connect wallet');
    });
    $$('[data-logout]').forEach((b) => { b.hidden = !W.connected(); });
    let bar = $('.netbar');
    const wrong = !!(W.provider && W.addr && W.chainId != null && !W.onChain());
    if (wrong && !bar) {
      bar = document.createElement('div'); bar.className = 'netbar';
      bar.innerHTML = '<span>Your wallet is on another network. SPYNX reads Robinhood Chain (4663).</span><button class="btn btn--xs" data-switch>Switch network</button>';
      document.body.appendChild(bar);
      $('[data-switch]', bar).addEventListener('click', () => W.switchChain());
    } else if (!wrong && bar) bar.remove();
  }
  W.paint = paint;

  SX.ready(() => {
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-wallet]'); if (b) { e.preventDefault(); W.open(); return; }
      const l = e.target.closest('[data-logout]'); if (l) { e.preventDefault(); W.logout(); }
    });
    paint();
    W.restore();
  });
})();
