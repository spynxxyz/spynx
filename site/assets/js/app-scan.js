/* SPYNX terminal · Overview (connected wallet) + Q-Scan (any address).
   Flow: token list from Blockscout in the browser → engine /api/scan (re-reads every number on-chain) → if the engine had no
   signed tx, the browser finds one on Blockscout and asks again → the public key is rebuilt again HERE from the raw tx
   (kit/recover.js) and compared with the engine's. Activity comes from Blockscout in the browser. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, C = SX.chain, W = window.SW, A = window.SXApp;
  const BY_ID = { 4663: 'robinhood', 1: 'ethereum', 42161: 'arbitrum', 8453: 'base' };
  const NAME = { 4663: 'Robinhood', 1: 'Ethereum', 42161: 'Arbitrum', 8453: 'Base' };

  function resultCard(r) {
    const risk = r.valueAtRiskUsd;
    return '<div class="pnl pnl--br res res--' + esc(r.status) + '">' + A.grade(r.grade, 'qg--xl') +
      '<div class="res__who"><div class="res__addr">' + esc(r.checksum || r.address) + '<button class="cp" type="button" data-copy="' + esc(r.address) + '" aria-label="Copy address">' + SX.icon('copy') + '</button><a class="xp" href="' + esc(SX.explorer('address', r.address)) + '" target="_blank" rel="noopener" aria-label="Open in explorer">' + SX.icon('ext') + '</a></div>' +
        '<div class="res__chips">' + A.status(r.status) + '<span class="chip chip--mute">' + esc(String(r.kind || '').replace('delegated-7702', '7702 delegated')) + '</span>' +
        (r.exposedOn || []).map((id) => '<span class="chip chip--down">' + esc(NAME[id] || id) + '</span>').join('') + A.exBadge(r) + '</div>' +
        '<ul class="res__why">' + (r.reasons || []).slice(0, 4).map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' +
      '<div class="res__risk"><div class="stat"><span class="lbl">Value at risk</span><span class="stat__v num ' + (risk ? 'down' : '') + '" data-roll-risk>' + (risk == null ? '—' : esc(F.usd(risk, { compact: false }))) + '</span><span class="stat__s">' + (r.status === 'CONTRACT' ? 'a contract has no key of its own' : r.status === 'SEALED' ? 'no key published yet' : 'one key controls it on every EVM chain') + '</span></div>' +
        '<div class="stat"><div class="score"><div class="bar"><i style="width:' + Math.max(0, Math.min(100, r.score || 0)) + '%"></i></div><span>' + esc(r.score) + '/100</span></div><span class="stat__s">Q-Grade score · A ≥ 90 · F &lt; 30</span></div></div></div>';
  }
  function statsRow(r, extra) {
    const rh = (r.chains || []).find((x) => x.chainId === 4663) || {};
    const ft = r.firstTx;
    const tok = r.tokens || {};
    return '<div class="stats mt16">' +
      '<div><span class="lbl">Total value</span><span class="stat__v num">' + esc(F.usd(r.valueUsd)) + '</span><span class="stat__s">ETH on 4 chains + priced tokens</span></div>' +
      '<div><span class="lbl">Robinhood balance</span><span class="stat__v num">' + esc(rh.balance != null ? F.eth(Number(rh.balance)) : '—') + '</span><span class="stat__s">' + esc(F.usd(rh.balanceUsd)) + ' · nonce ' + esc(F.int(rh.nonce)) + '</span></div>' +
      '<div><span class="lbl">First signed tx</span><span class="stat__v num">' + (ft ? esc(F.ago(ft.time)) : '—') + '</span><span class="stat__s">' + (ft ? esc(NAME[ft.chainId] || ft.chainId) + ' · block ' + esc(F.int(ft.block)) : r.status === 'SEALED' ? 'none: the key is still private' : 'not found') + '</span></div>' +
      '<div><span class="lbl">Robinhood tokens</span><span class="stat__v num">' + esc(F.int(r._bs ? Math.max(r._bs.n, tok.count || 0) : tok.count != null ? tok.count : (tok.items || []).length)) + '</span><span class="stat__s">' + esc(r._bs ? 'from the explorer list' : tok.complete ? 'full list' : tok.source === 'rpc:pons-top40' ? 'top-40 Pons check' : 'from the explorer list') + '</span></div>' +
      (extra || '') + '</div>';
  }
  function pkPanel(r, local) {
    const p = r.publicKey;
    if (!p) {
      return '<div class="pnl"><div class="pnl__hd"><h3>Public key</h3></div><div class="pnl__bd">' + (r.status === 'SEALED'
        ? SX.empty('No public key published', 'This address has never signed a transaction on the four chains, so its public key is still private. Keep it that way for cold storage.', 'lock')
        : r.status === 'CONTRACT' ? SX.empty('A contract has no key', 'Contracts are controlled by code. The keys that matter are the ones of whoever controls it.', 'doc')
          : SX.empty('No signed transaction found yet', 'The address is exposed, but no transaction it signed could be read right now. Try again in a minute.', 'alert')) + '</div></div>';
    }
    const t = p.tx || {};
    const lm = local && local.ok;
    return '<div class="pnl pnl--br"><div class="pnl__hd"><h3>Public key · recovered</h3><span class="sp"></span>' + (lm ? '<span class="chip chip--up"><i></i>rebuilt in your browser</span>' : '<span class="chip chip--mute" data-local-chip>engine</span>') + '</div><div class="pnl__bd"><div class="pk">' +
      '<div class="pk__row"><span>From tx</span><code><a class="lnk" href="' + esc(t.url || SX.explorer('tx', t.hash, BY_ID[t.chainId])) + '" target="_blank" rel="noopener">' + esc(F.short(t.hash, 10)) + '</a> · ' + esc(NAME[t.chainId] || t.chainId) + ' · type ' + esc(t.type) + ' · block ' + esc(F.int(t.block)) + '</code></div>' +
      '<div class="pk__row"><span>Signing hash</span><code>' + esc(t.signingHash) + '</code></div>' +
      '<div class="pk__row"><span>Public key</span><code>' + esc(p.publicKey) + '<button class="cp" type="button" data-copy="' + esc(p.publicKey) + '" aria-label="Copy public key">' + SX.icon('copy') + '</button></code></div>' +
      '<div class="pk__row"><span>keccak256</span><code>' + esc(p.pubkeyKeccak) + '</code></div>' +
      '<div class="pk__eq' + (p.match ? '' : ' is-bad') + '">keccak256(pubkey)[12:] = ' + esc(p.derivedAddress) + (p.match ? ' = address ✓' : ' ≠ address ✗') + '</div>' +
      '<div data-local>' + (local ? localLine(local) : '<p class="hint">Rebuilding the key from the raw transaction in this browser…</p>') + '</div>' +
      '<p class="src">The signature (r, s, v) and the signing hash give back exactly one public key. Anyone can repeat it: <a href="/verify#recover">Verify → recover a key</a>.</p>' +
      '</div></div></div>';
  }
  function localLine(l) {
    if (!l.ok) return '<p class="hint warn">' + esc(l.msg || 'Could not rebuild it in this browser right now.') + '</p>';
    return '<div class="check is-ok"><i>✓</i><span>Rebuilt here from the raw transaction (' + esc(l.rpc) + '): same public key as the engine, tx hash recomputed ' + (l.txHashMatch ? 'and matching' : 'but different') + '.<small>' + esc(l.ms) + ' ms · kit/recover.js · @noble/curves</small></span></div>';
  }
  function chainsTable(r) {
    return '<div class="pnl"><div class="pnl__hd"><h3>Four chains, one key</h3><span class="sp"></span><span class="pnl__meta">read on-chain</span></div><div class="tbl-wrap"><table class="tbl chains"><thead><tr><th>Chain</th><th class="r">Nonce</th><th class="r">Balance</th><th class="r">USD</th><th>Status</th><th>First tx</th></tr></thead><tbody>' +
      (r.chains || []).map((c) => '<tr><td>' + esc(c.name) + (c.delegate ? ' <span class="chip chip--next">7702</span>' : '') + '</td><td class="r">' + (c.ok ? esc(F.int(c.nonce)) : '<span class="warn">rpc busy</span>') + '</td><td class="r">' + esc(c.balance != null ? F.eth(Number(c.balance)) : '—') + '</td><td class="r">' + esc(F.usd(c.balanceUsd)) + '</td><td>' + (c.exposed ? '<span class="chip chip--exposed"><i></i>exposed</span>' : c.kind === 'contract' ? '<span class="chip chip--contract">contract</span>' : c.ok ? '<span class="chip chip--sealed"><i></i>sealed</span>' : '—') + '</td><td>' +
        (c.firstTx ? '<a class="lnk" href="' + esc(c.firstTx.url) + '" target="_blank" rel="noopener">' + esc(F.ago(c.firstTx.time)) + ' ago</a>' : '<span class="dim">' + esc(c.txLookup === 'browser' ? 'see explorer' : c.exposed ? '—' : 'none') + '</span>') + '</td></tr>').join('') +
      '</tbody></table></div></div>';
  }
  function tokensTable(r) {
    const t = r.tokens || {}, items = (t.items || []).slice().sort((a, b) => (b.valueUsd || 0) - (a.valueUsd || 0));
    // rows the engine did not re-read (beyond its top-N, or its RPC read failed): shown from the explorer list, marked as such
    const seen = new Set(items.map((x) => String(x.address).toLowerCase()));
    const unread = new Set(((t.unread || [])).map((x) => String(x.address || x).toLowerCase()));
    const sent = new Set(r._bs && r._bs.sent || []);
    const extra = (r._bs ? r._bs.items : []).map((x) => {
      const a = String(x.token.address_hash || x.token.address).toLowerCase(), d = Number(x.token.decimals || 18), rate = Number(x.token.exchange_rate) || null, bal = Number(x.value) / 10 ** d;
      return { address: a, symbol: x.token.symbol, name: x.token.name, balance: bal, priceUsd: rate, valueUsd: rate ? bal * rate : null, bs: true };
    }).filter((x) => !seen.has(x.address) && (unread.has(x.address) || !sent.has(x.address)));
    const rows = items.concat(extra).slice(0, 25);
    const meta = t.source === 'rpc:pons-top40' ? 'top-40 Pons check' : items.length && extra.length ? items.length + ' read on-chain · ' + extra.length + ' explorer only' : extra.length ? 'explorer list (on-chain read did not answer)' : 'explorer list · balances on-chain';
    return '<div class="pnl"><div class="pnl__hd"><h3>Tokens on Robinhood Chain</h3><span class="sp"></span><span class="pnl__meta">' + esc(meta) + '</span></div>' +
      (rows.length ? '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Token</th><th class="r">Balance</th><th class="r">Price</th><th class="r">Value</th><th></th></tr></thead><tbody>' +
        rows.map((x) => '<tr class="is-click" data-href="/radar/' + esc(x.address) + '"><td class="t-l"><div class="tok"><span class="tok__ph">' + esc(String(x.symbol || '?').slice(0, 2)) + '</span><div><b>' + esc(x.name || x.symbol || '—') + '</b><span>$' + esc(x.symbol || '') + (x.bs ? (unread.has(x.address) ? ' · unread, explorer value' : ' · explorer') : '') + '</span></div></div></td><td class="r">' + esc(F.tok(Number(x.balance))) + '</td><td class="r">' + esc(F.usd(x.priceUsd)) + '</td><td class="r ink">' + esc(F.usd(x.valueUsd)) + '</td><td class="r"><a class="go" href="/radar/' + esc(x.address) + '">' + SX.icon('radar') + 'Radar</a></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="pnl__bd">' + SX.empty('No tokens found', t.complete ? 'This address holds no tokens on Robinhood Chain.' : 'None of the checked tokens are held here.', 'grid') + '</div>') + '</div>';
  }
  function activityPanel() {
    return '<div class="pnl"><div class="pnl__hd"><h3>Activity · Robinhood Chain</h3><span class="sp"></span><span class="pnl__meta">Blockscout, from your browser</span></div><div class="pnl__bd pnl__bd--flush" data-act>' + SX.skel(5, [50, 90, 120, 70]) + '</div></div>';
  }
  async function activity(el, a, c) {
    const box = $('[data-act]', el); if (!box) return;
    try {
      const d = await C.bs('robinhood', '/addresses/' + a + '/transactions', { ttl: 30000, timeout: 9000 });
      if (!c.alive()) return;
      const items = (d && d.items) || [];
      if (!items.length) { box.innerHTML = '<div class="pnl__bd">' + SX.empty('No transactions on Robinhood Chain', 'Nothing sent or received here yet.', 'clock') + '</div>'; return; }
      box.innerHTML = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Age</th><th>Method</th><th></th><th>Counterparty</th><th class="r">Value</th><th>Tx</th></tr></thead><tbody>' + items.slice(0, 10).map((t) => {
        const out = t.from && t.from.hash && t.from.hash.toLowerCase() === a.toLowerCase();
        const cp = out ? t.to && t.to.hash : t.from && t.from.hash;
        const ts = t.timestamp ? Date.parse(t.timestamp) / 1000 : null;
        return '<tr><td>' + esc(F.ago(ts)) + '</td><td>' + esc(t.method || (t.value && t.value !== '0' ? 'transfer' : 'call')) + '</td><td>' + (out ? '<span class="chip chip--down">out</span>' : '<span class="chip chip--up">in</span>') + '</td><td>' + SX.addr(cp) + '</td><td class="r">' + esc(F.eth(Number(t.value || 0) / 1e18)) + '</td><td><a class="lnk" href="' + esc(SX.explorer('tx', t.hash)) + '" target="_blank" rel="noopener">' + esc(F.short(t.hash, 5)) + '</a>' + (t.status && t.status !== 'ok' ? ' <span class="chip chip--down">' + esc(t.status) + '</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    } catch (e) { SX.fail(box, e, () => activity(el, a, c)); }
  }
  // rebuild the public key in THIS browser from the raw tx and compare with the engine
  async function rebuildLocal(r) {
    const t = r.publicKey && r.publicKey.tx; if (!t || !window.SpynxRecover) return null;
    const ch = C.CHAINS[BY_ID[t.chainId]]; if (!ch) return null;
    const t0 = performance.now();
    for (const url of ch.rpc) {
      try {
        const tx = await window.SpynxRecover.fetchTx(url, t.hash);
        const k = window.SpynxRecover.fromRpcTx(tx);
        const same = k.publicKey.toLowerCase() === String(r.publicKey.publicKey).toLowerCase() && k.address === r.address.toLowerCase();
        return { ok: same, rpc: new URL(url).host, ms: Math.round(performance.now() - t0), txHashMatch: k.txHashMatch, msg: same ? '' : 'The key rebuilt here does not match the engine. Do not trust this result; check it on /verify.' };
      } catch (e) { /* next node */ }
    }
    return { ok: false, msg: 'Public RPC nodes did not return the raw transaction right now.' };
  }

  async function bindBox(el, a, c) {
    const box = $('[data-bindbox]', el); if (!box) return;
    try {
      const d = await SX.api('/api/bind/' + a, { ttl: 20000 });
      if (!c.alive()) return;
      if (d.bound) {
        const b = d.bindings[0];
        box.innerHTML = '<div class="check is-ok"><i>✓</i><span>Bound to an ML-DSA-65 key since Robinhood block ' + esc(F.int(b.block)) + '.<small>' + esc(b.id) + ' · ' + esc(b.issued) + '</small></span></div><div class="row-acts mt16"><a class="btn btn--sm" href="/registry#' + esc(b.id) + '">Open in registry</a><a class="btn btn--sm btn--ghost" href="/app#bind">Bind another key</a></div>';
      } else {
        box.innerHTML = '<p class="hint">No post-quantum key is bound to this wallet yet. A Q-Bind is a public, timestamped statement signed by this wallet <b>and</b> a fresh ML-DSA-65 key: if a migration path ever needs proof of who controlled the wallet before Q-Day, this is it.</p><div class="row-acts mt16"><a class="btn btn--q btn--sm" href="/app#bind">' + SX.icon('bind') + 'Start Q-Bind</a></div>';
      }
    } catch (e) { SX.fail(box, e, () => bindBox(el, a, c)); }
  }
  async function spynxBalance(el, a) {
    const box = $('[data-spx]', el); if (!box) return;
    const ca = SX.ca();
    if (!ca) { box.innerHTML = '<span class="lbl">$SPYNX balance</span><span class="stat__v num dim">—</span><span class="stat__s">activates at launch</span>'; return; }
    try {
      const [bal, dec] = await C.batch('robinhood', [['eth_call', [{ to: ca, data: '0x70a08231' + a.slice(2).toLowerCase().padStart(64, '0') }, 'latest']], ['eth_call', [{ to: ca, data: '0x313ce567' }, 'latest']]]);
      const d = dec.result ? Number(BigInt(dec.result)) : 18;
      const v = bal.result ? Number(BigInt(bal.result)) / Math.pow(10, d) : null;
      box.innerHTML = '<span class="lbl">$SPYNX balance</span><span class="stat__v num">' + esc(F.tok(v)) + '</span><span class="stat__s"><a class="lnk" href="/app#token">open the $SPYNX panel →</a></span>';
    } catch (e) { box.innerHTML = '<span class="lbl">$SPYNX balance</span><span class="stat__v num dim">—</span><span class="stat__s">RPC busy, retrying</span>'; }
  }

  const TOK_MAX = 60;
  let freshNext = false;
  async function runScan(out, addr, c, own) {
    const a = addr.toLowerCase();
    out.innerHTML = '<div class="log" data-log></div><div data-res class="mt16">' + SX.skel(6, [60, 220, 120, 90, 90]) + '</div>';
    const say = A.log($('[data-log]', out));
    const t0 = performance.now();
    say('<span class="p">›</span> q-scan ' + esc(F.short(a, 6)) + ' <span class="k">· Robinhood 4663 · Ethereum 1 · Arbitrum 42161 · Base 8453</span>');
    const tl = say('<span class="p">›</span> token list · robinhoodchain.blockscout.com <span class="k">(from your browser)</span>…');
    const tb = await A.bsList('robinhood', '/addresses/' + a + '/token-balances', 4500);
    if (!c.alive()) return;
    // largest holdings first (Blockscout value × rate when it has a price); the engine re-reads up to TOK_MAX on-chain
    const usdOf = (x) => { const r = Number(x.token.exchange_rate), d = Number(x.token.decimals || 18); return r > 0 ? (Number(x.value) / 10 ** d) * r : 0; };
    const all = Array.isArray(tb) ? tb.filter((x) => x && x.token && /ERC-20/i.test(x.token.type || 'ERC-20') && x.value && x.value !== '0' && (x.token.address_hash || x.token.address))
      .sort((p, q) => usdOf(q) - usdOf(p)) : null;
    const toks = all ? all.map((x) => String(x.token.address_hash || x.token.address).toLowerCase()).slice(0, TOK_MAX) : null;
    tl.innerHTML += all ? ' <span class="up">✓</span> ' + all.length + ' tokens' + (all.length > TOK_MAX ? ' <span class="k">· the ' + TOK_MAX + ' largest re-read by the engine</span>' : '') : ' <span class="warn">skipped</span> <span class="k">engine checks the top-40 Pons tokens</span>';
    const el2 = say('<span class="p">›</span> engine /api/scan <span class="k">re-reads every balance and nonce on-chain</span>…');
    let r;
    try {
      r = await SX.api('/api/scan?address=' + a + (toks && toks.length ? '&tokens=' + toks.join(',') : ''), { ttl: freshNext ? 0 : 30000 });
      freshNext = false;
    } catch (e) {
      if (!c.alive()) return;
      el2.innerHTML += ' <span class="down">✗</span>';
      SX.fail($('[data-res]', out), e, () => runScan(out, addr, c, own)); return;
    }
    if (!c.alive()) return;
    const tUnread = (r.tokens && r.tokens.unread || []).length;
    el2.innerHTML += (r.partial ? ' <span class="warn">partial</span>' + (tUnread ? ' <span class="k">' + tUnread + ' token balances unread</span>' : '') : ' <span class="up">✓</span>') + ' <span class="k">' + ((performance.now() - t0) / 1000).toFixed(1) + ' s</span>';
    say('<span class="p">›</span> status <b class="' + (r.status === 'EXPOSED' ? 'down' : r.status === 'SEALED' ? 'up' : 'vi') + '">' + esc(r.status) + '</b> <span class="k">·</span> Q-Grade <b>' + esc(r.grade) + '</b> <span class="k">·</span> at risk ' + esc(F.usd(r.valueAtRiskUsd)));
    // the engine found no signed tx: find one in the browser (Blockscout) and ask again
    if (!r.publicKey && r.exposed) {
      const cand = (r.chains || []).filter((x) => x.exposed && BY_ID[x.chainId]);
      for (const ch of cand) {
        const l = say('<span class="p">›</span> looking for a signed tx on ' + esc(ch.name) + ' <span class="k">(browser)</span>…');
        const d = await A.bsList(BY_ID[ch.chainId], '/addresses/' + a + '/transactions?filter=from', 6000);
        if (!c.alive()) return;
        const h = d && d.items && d.items[0] && d.items[0].hash;
        if (!h) { l.innerHTML += ' <span class="k">none</span>'; continue; }
        l.innerHTML += ' <span class="up">✓</span> ' + esc(F.short(h, 6));
        try { const r2 = await SX.api('/api/scan?address=' + a + '&tx=' + h + '&txChain=' + ch.chainId + (toks && toks.length ? '&tokens=' + toks.join(',') : ''), { ttl: 30000 }); if (r2.publicKey) { r = r2; break; } } catch (e) {}
      }
    }
    if (!c.alive()) return;
    r._bs = all ? { n: all.length, sent: toks, items: all } : null;
    A.lastScan = r;
    renderResult(out, r, c, own);
    if (r.publicKey) {
      const l = say('<span class="p">›</span> rebuilding the public key here from the raw tx <span class="k">kit/recover.js</span>…');
      const loc = await rebuildLocal(r);
      if (!c.alive()) return;
      l.innerHTML += loc && loc.ok ? ' <span class="up">✓ same key</span> <span class="k">' + loc.ms + ' ms</span>' : ' <span class="warn">' + esc((loc && loc.msg) || 'skipped') + '</span>';
      const box = $('[data-local]', out); if (box && loc) box.innerHTML = localLine(loc);
      const chip = $('[data-local-chip]', out); if (chip && loc && loc.ok) { chip.className = 'chip chip--up'; chip.innerHTML = '<i></i>rebuilt in your browser'; }
    }
  }
  function renderResult(out, r, c, own) {
    const res = $('[data-res]', out);
    const share = SX.shareBase() + '/scan/' + r.address;
    res.innerHTML = resultCard(r) + A.partial(r, (r.tokens && r.tokens.unread || []).length, 'token balances unread') + statsRow(r, own ? '<div data-spx></div>' : '') +
      '<div class="g21 mt16"><div class="col">' + pkPanel(r, null) + chainsTable(r) + activityPanel() + '</div><div class="col">' +
        (own ? '<div class="pnl"><div class="pnl__hd"><h3>Q-Bind</h3><span class="sp"></span><span class="pnl__meta">ML-DSA-65</span></div><div class="pnl__bd" data-bindbox>' + SX.skel(2, [200, 120]) + '</div></div>' : '') +
        tokensTable(r) +
        '<div class="pnl"><div class="pnl__hd"><h3>Share this scan</h3></div><div class="pnl__bd"><div class="mono-blk">' + esc(share) + '</div><div class="row-acts mt16"><button class="btn btn--sm" type="button" data-copy="' + esc(share) + '">' + SX.icon('copy') + '<span class="copy__t">Copy link</span></button>' + A.watchBtn({ kind: 'wallet', id: r.address, sym: F.short(r.address) }) + '<span class="hint">watch: alert on its next signed tx</span></div>' +
          ((r.notes || []).length ? '<div class="flags mt16">' + (r.notes || []).slice(0, 3).map((n) => '<div class="flag flag--info">' + SX.icon('doc') + '<span>' + esc(n) + '</span></div>').join('') + '</div>' : '') +
          '<p class="src mt16">Engine response signed by the SPYNX engine key at ' + esc(F.utc(r.ts)) + '. <a href="/verify#receipt">Check a receipt</a>.</p></div></div>' +
      '</div></div>';
    const pr = $('[data-partial-retry]', res);
    if (pr) pr.addEventListener('click', () => { freshNext = true; runScan(out, r.address, c, own); });
    activity(out, r.address, c);
    if (own) { bindBox(out, r.address, c); spynxBalance(out, r.address); }
  }

  /* ───────── Overview (connected) ───────── */
  A.panes.overview = (el, arg, c) => {
    const a = W.addr;
    A.headR('<button class="btn btn--sm" type="button" data-rescan>' + SX.icon('refresh') + 'Rescan</button><a class="btn btn--sm btn--ghost" href="/app#scan">' + SX.icon('search') + 'Check another address</a>');
    const out = document.createElement('div'); el.appendChild(out);
    runScan(out, a, c, true);
    c.dom($('[data-rescan]'), 'click', () => { A.cur = null; A.fromPath(); });
    c.on('wallet-ready', () => { A.cur = null; A.fromPath(); });
  };

  /* ───────── Q-Scan (any address) ───────── */
  A.panes.scan = (el, arg, c) => {
    const rec = A.recent('scan');
    el.innerHTML = '<form class="qbig" data-q><input class="inp" name="a" value="' + esc(SX.isAddr(arg) ? arg : '') + '" placeholder="Paste any wallet address (0x…)" spellcheck="false" autocomplete="off" aria-label="Wallet address"><button class="btn btn--pri" type="submit">' + SX.icon('scan') + 'Q-Scan</button></form>' +
      '<div class="qrec">' + (W.connected() ? '<button type="button" data-a="' + esc(W.addr) + '">my wallet · ' + esc(F.short(W.addr)) + '</button>' : '') + rec.filter((x) => !W.connected() || x !== W.addr).map((x) => '<button type="button" data-a="' + esc(x) + '">' + esc(F.short(x)) + '</button>').join('') + '</div><div data-out></div>';
    const f = $('[data-q]', el), out = $('[data-out]', el);
    c.dom(f, 'submit', (e) => {
      e.preventDefault(); const i = f.elements.a; const a = SX.extractAddr(i.value);
      if (!a) { i.classList.add('is-bad'); i.focus(); setTimeout(() => i.classList.remove('is-bad'), 1500); return; }
      A.go('scan', a.toLowerCase());
    });
    c.dom($('.qrec', el), 'click', (e) => { const b = e.target.closest('[data-a]'); if (b) A.go('scan', b.dataset.a); });
    if (arg && !SX.isAddr(arg)) { out.innerHTML = SX.empty('That is not an address', 'An address is 0x followed by 40 hex characters.', 'alert'); return; }
    if (!arg) {
      out.innerHTML = '<div class="g3">' + [
        ['scan', 'Four chains, one key', 'The same address on Robinhood Chain, Ethereum, Arbitrum and Base is controlled by the same key. One signature anywhere exposes it everywhere.'],
        ['key', 'Key rebuilt in your browser', 'SPYNX takes one transaction the wallet signed and rebuilds the 64-byte public key from it, on this page, with open code.'],
        ['shield', 'A grade with reasons', 'EXPOSED, SEALED or CONTRACT, a Q-Grade from A to F and the value that sits behind the key, in plain words.'],
      ].map((x) => '<div class="pnl"><div class="pnl__bd"><span class="state__ic" style="display:inline-grid;margin-bottom:12px">' + SX.icon(x[0]) + '</span><h3 style="font-size:17px;letter-spacing:-.02em">' + x[1] + '</h3><p class="hint" style="margin-top:8px">' + x[2] + '</p></div></div>').join('') + '</div>';
      return;
    }
    A.recent('scan', arg);
    A.headR('<button class="btn btn--sm" type="button" data-rescan>' + SX.icon('refresh') + 'Rescan</button>');
    c.dom($('[data-rescan]'), 'click', () => { A.cur = null; A.fromPath(); });
    // a contract pasted into Scan → offer Radar
    C.isContract('robinhood', arg).then((isC) => { if (isC && c.alive()) { const n = document.createElement('div'); n.className = 'flag flag--info'; n.style.marginBottom = '14px'; n.innerHTML = SX.icon('radar') + '<span>This is a contract on Robinhood Chain. If it is a token, <a class="lnk" href="/radar/' + esc(arg) + '">open it in Token Radar →</a></span>'; out.before(n); } }).catch(() => {});
    runScan(out, arg, c, W.connected() && W.addr === arg.toLowerCase());
  };
  A.rebuildLocal = rebuildLocal;
})();
