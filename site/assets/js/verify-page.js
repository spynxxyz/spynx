/* SPYNX /verify: every check runs in this browser with kit/recover.js + kit/verify.js (the files the engine runs). */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, C = SX.chain;
  const R = () => window.SpynxRecover, V = () => window.SpynxVerify;
  const ck = (ok, t, s) => '<div class="check ' + (ok ? 'is-ok' : ok === null ? '' : 'is-bad') + '"><i>' + (ok ? '✓' : ok === null ? '·' : '✗') + '</i><span>' + t + (s ? '<small>' + s + '</small>' : '') + '</span></div>';
  let signer = null;
  const getSigner = async () => { if (signer) return signer; const h = await SX.api('/api/health', { ttl: 60000 }); signer = String(h.signer || '').toLowerCase(); return signer; };

  /* A · recover */
  async function recover(chain, hash, out) {
    out.innerHTML = SX.skel(3, [300]);
    const ch = C.CHAINS[chain];
    for (const url of ch.rpc) {
      try {
        const t0 = performance.now();
        const tx = await R().fetchTx(url, hash);
        const k = R().fromRpcTx(tx);
        const p = R().proof(k.publicKey, tx.from);
        out.innerHTML = '<div class="g2 mt16"><div>' +
          ck(true, 'Transaction read from ' + esc(new URL(url).host), 'type ' + esc(k.type) + ' · chain ' + esc(k.chainId == null ? 'pre-155' : k.chainId) + ' · ' + Math.round(performance.now() - t0) + ' ms') +
          ck(k.txHashMatch, 'Transaction hash recomputed from its fields', esc(k.txHashComputed)) +
          ck(true, 'Public key recovered from (r, s, v) and the signing hash', esc(k.publicKey)) +
          ck(p.match, 'keccak256(publicKey[1:])[12:] = sender', esc(p.derived) + (p.match ? ' = ' : ' ≠ ') + esc(String(tx.from).toLowerCase())) +
          '</div><div><div class="mono-blk">signingHash ' + esc(k.signingHash) + '\nrecoveryBit ' + esc(k.recoveryBit) + '\nkeccak(pub)  ' + esc(p.pubkeyKeccak) + '\naddress      ' + esc(p.derived) + '</div><p class="src mt16">Open the same sender in <a href="/scan/' + esc(p.derived) + '">Q-Scan</a> or the tx in <a href="' + esc(SX.explorer('tx', hash, chain)) + '" target="_blank" rel="noopener">Blockscout</a>.</p></div></div>';
        return;
      } catch (e) { if (/internal|0x6a|0x7e|not supported|unsupported/i.test(e.message)) { out.innerHTML = ck(false, 'This transaction type has no user signature', esc(e.message)); return; } }
    }
    out.innerHTML = ck(false, 'Could not read that transaction', 'Check the hash and the chain. Public RPC nodes may also be busy.');
  }

  /* B · bind */
  async function bind(q, out) {
    out.innerHTML = SX.skel(4, [300]);
    try {
      const [d, sg] = await Promise.all([SX.api('/api/bind/' + encodeURIComponent(q), { ttl: 0 }), getSigner()]);
      const list = d.binding ? [d.binding] : d.bindings || [];
      if (!list.length) { out.innerHTML = SX.empty('No binding for this wallet yet', 'Bindings appear here after a Q-Bind in the terminal.', 'bind'); return; }
      out.innerHTML = list.slice(0, 5).map((b) => {
        const v = V().bind(b), st = V().statement(b.bindingReceipt || {}, sg);
        const want = st.data ? st.data.messageKeccak === V().keccakHex(b.message) : false;
        return '<div class="pnl mt16"><div class="pnl__hd"><h3>' + esc(b.id) + '</h3><span class="sp"></span>' + (v.valid && st.valid && want ? '<span class="chip chip--up"><i></i>valid</span>' : '<span class="chip chip--down"><i></i>check failed</span>') + '</div><div class="pnl__bd">' +
          '<div class="mono-blk" style="white-space:pre-wrap">' + esc(b.message) + '</div>' +
          ck(!!v.fields, 'Message is a SPYNX Q-Bind v1 message (7 lines, \\n, no trailing newline)', v.fields ? 'wallet ' + esc(v.fields.wallet) + ' · block ' + esc(v.fields.block) : esc(v.reason)) +
          ck(v.walletSigValid, 'Wallet signature (EIP-191) recovers to the wallet line', esc(v.recovered || '')) +
          ck(v.pqPubHashMatch, 'sha3-256(ML-DSA-65 public key) matches line 5', esc(b.pqPubSha3)) +
          ck(v.pqSigValid, 'ML-DSA-65 signature verifies over the same bytes', '3,309-byte signature · 1,952-byte key · FIPS 204') +
          ck(st.valid && want, 'Engine receipt signed by ' + esc(F.short(sg, 6)) + ' and names this exact message', 'accepted ' + esc(F.iso(b.accepted)) + ' · messageKeccak ' + esc(F.short(st.data && st.data.messageKeccak, 8))) +
          '<p class="src mt16">' + esc(b.claim) + '</p></div></div>';
      }).join('');
    } catch (e) { SX.fail(out, e, () => bind(q, out)); }
  }

  /* C · seed chain + pick */
  async function chainAll(out, meta) {
    out.innerHTML = SX.skel(3, [300]);
    try {
      const [lt, sg] = await Promise.all([SX.api('/api/seed/latest', { ttl: 0 }), getSigner()]);
      const top = lt.pulse ? lt.pulse.n : -1;
      if (top < 0) { out.innerHTML = SX.empty('No pulse yet', '', 'seed'); return; }
      const from = Math.max(0, top - 199);
      const r = await SX.api('/api/seed?from=' + from + '&to=' + top, { ttl: 0 });
      const P = r.pulses || [];
      let prev = from > 0 ? (await SX.api('/api/seed/' + (from - 1), { ttl: 0 })).pulse : null, ok = 0, bad = [];
      P.forEach((p) => { const v = V().pulse(p, prev, sg); if (v.valid) ok++; else bad.push('#' + p.n + ' ' + v.reason); prev = p; });
      meta.textContent = 'pulses #' + from + '–#' + top + ' · signer ' + F.short(sg, 6);
      out.innerHTML = ck(ok === P.length, ok + ' of ' + P.length + ' pulses recompute, are signed by the engine key and link to the previous seed', bad.length ? esc(bad.slice(0, 3).join(' · ')) : 'latest seed ' + esc(P.length ? P[P.length - 1].seed : '')) +
        (lt.missedHours && lt.missedHours.length ? ck(null, lt.missedHours.length + ' hour(s) without a pulse, listed openly', esc(lt.missedHours.slice(0, 3).map((m) => m.hour + ' ' + (m.error || '')).join(' · '))) : '');
    } catch (e) { SX.fail(out, e, () => chainAll(out, meta)); }
  }

  /* D · receipts */
  function rc(raw, out) {
    getSigner().then((sg) => {
      const v = V().receipt(raw, sg);
      out.innerHTML = ck(v.bodyMatch, 'Body hash matches: keccak256(response without receipt)', v.path ? 'path ' + esc(v.path) + ' · signed ' + esc(F.iso(v.at)) : esc(v.reason)) +
        ck(v.signerMatch, 'Signature recovers to the published engine signer', esc(v.recovered || '—') + ' vs ' + esc(sg)) + ck(v.valid, v.valid ? 'Valid SPYNX receipt' : 'Not valid', esc(v.reason));
    }).catch((e) => { out.innerHTML = ck(false, 'Could not read the published signer', esc(e.message)); });
  }

  /* E · signer */
  async function signerBox() {
    const el = $('[data-signer]');
    try {
      const r = await fetch('/api/health', { headers: { accept: 'application/json' } });
      const h = await r.json(); const hd = (r.headers.get('x-spynx-signer') || '').toLowerCase();
      signer = String(h.signer || '').toLowerCase();
      const rs = await SX.api('/api/receipts/signer', { ttl: 60000 }).catch(() => ({}));
      el.innerHTML = '<dl class="kv"><div><dt>Engine signer</dt><dd>' + SX.addr(signer, { full: true }) + '</dd></div><div><dt>Header x-spynx-signer</dt><dd class="' + (hd === signer ? 'up' : 'warn') + '">' + (hd ? (hd === signer ? 'same ✓' : esc(hd)) : 'not exposed to this page') + '</dd></div><div><dt>Scheme</dt><dd>' + esc(rs.scheme || 'EIP-191 personal_sign') + '</dd></div><div><dt>Issuer</dt><dd>' + esc(rs.issuer || h.issuer || 'spynx.xyz') + '</dd></div><div><dt>Engine</dt><dd>' + esc(h.name || 'SPYNX engine') + ' v' + esc(h.version || '1') + ' · db ' + esc(h.db || '—') + '</dd></div></dl>';
    } catch (e) { SX.fail(el, e, signerBox); }
  }

  /* F · Pons settings for $SPYNX (live) */
  async function pons() {
    const el = $('[data-pons]'), ca = SX.ca();
    if (!ca) { el.innerHTML = '<div class="check"><i>·</i><span><b>Read live from Pons once the token exists.</b><small>The contract address is published at the top of the home page. This box re-reads config.js on its own and fills in pair, fee recipient and creator tax straight from the Pons API.</small></span></div>'; return; }
    el.innerHTML = SX.skel(5, [260]);
    try {
      const r = await SX.api('/api/token?ca=' + ca, { ttl: 15000 });
      const p = r.pons || {}, fr = p.feeRecipient || {}, q = p.quote || {}, bb = p.buyback || {};
      if (!p.isPons) { el.innerHTML = ck(false, p.isPons === false ? 'Pons does not list this contract' : 'Pons did not answer right now', esc(p.note || 'Try again in a minute.')); return; }
      el.innerHTML = '<dl class="kv"><div><dt>Contract</dt><dd>' + '<a href="/#top">the CA at the top of the home page</a>' + '</dd></div><div><dt>Pair / quote</dt><dd>' + esc(q.symbol || '—') + (q.isNative ? ' (native)' : q.address ? ' ' + SX.addr(q.address) : '') + '</dd></div><div><dt>Fee recipient</dt><dd>' + esc(fr.type || '—') + (fr.address ? ' ' + SX.addr(fr.address) : '') + '</dd></div><div><dt>Creator tax</dt><dd>' + esc(F.bps(p.creatorTaxBps || 0)) + '</dd></div><div><dt>Stage</dt><dd>' + esc(p.stage || '—') + '</dd></div><div><dt>Deployer</dt><dd>' + SX.addr(p.deployer) + '</dd></div><div><dt>Buyback</dt><dd>' + (bb.enabled ? 'on' : 'off') + '</dd></div><div><dt>Read at</dt><dd>' + esc(F.iso(p.readAt)) + '</dd></div></dl><p class="src mt16">Source: <a href="' + esc(p.source || '#') + '" target="_blank" rel="noopener">' + 'Pons launch API</a> for that contract · response signed by the engine (check it in D).</p>';
    } catch (e) { SX.fail(el, e, pons); }
  }
  function team() {
    const el = $('[data-team]'), t = (SX.cfg().teamWallets || []).filter((x) => x && SX.isAddr(x.address || x));
    el.innerHTML = t.length ? '<dl class="kv">' + t.map((x) => '<div><dt>' + esc(x.label || 'Team wallet') + '</dt><dd>' + SX.addr(x.address || x, { full: true, href: '/scan/' + (x.address || x) }) + '</dd></div>').join('') + '</dl>'
      : '<div class="check"><i>·</i><span><b>Published at launch.</b><small>This list fills in from config.js on its own; each wallet then opens in Q-Scan and can be watched.</small></span></div>';
  }

  SX.ready(() => {
    const fr = $('[data-recover]'), ro = $('[data-recover-out]');
    fr.addEventListener('submit', (e) => { e.preventDefault(); const h = (fr.elements.tx.value.match(/0x[0-9a-fA-F]{64}/) || [])[0]; if (!h) { fr.elements.tx.classList.add('is-bad'); setTimeout(() => fr.elements.tx.classList.remove('is-bad'), 1500); return; } recover(fr.elements.chain.value, h, ro); });
    $('[data-sample]').addEventListener('click', async () => {
      ro.innerHTML = SX.skel(2, [300]);
      try {
        const b = await C.rpc('robinhood', 'eth_getBlockByNumber', ['latest', true]);
        const t = (b.transactions || []).find((x) => ['0x0', '0x1', '0x2', '0x3', '0x4'].includes(x.type));
        if (!t) { ro.innerHTML = ck(null, 'The newest block had no user transaction. Try again.'); return; }
        fr.elements.chain.value = 'robinhood'; fr.elements.tx.value = t.hash; recover('robinhood', t.hash, ro);
      } catch (e) { ro.innerHTML = ck(false, 'RPC busy', esc(e.message)); }
    });
    const fb = $('[data-bind]'), bo = $('[data-bind-out]');
    fb.addEventListener('submit', (e) => { e.preventDefault(); const v = fb.elements.q.value.trim(); const m = v.match(/qb_[0-9a-f]{20}/) || v.match(/0x[0-9a-fA-F]{40}/); if (!m) { fb.elements.q.classList.add('is-bad'); setTimeout(() => fb.elements.q.classList.remove('is-bad'), 1500); return; } bind(m[0].toLowerCase(), bo); });
    $('[data-chain]').addEventListener('click', () => chainAll($('[data-chain-out]'), $('[data-chain-meta]')));
    const fp = $('[data-pick]');
    fp.addEventListener('submit', (e) => {
      e.preventDefault(); const out = $('[data-pick-out]');
      try {
        const ents = fp.elements.entries.value.split('\n').map((x) => x.trim()).filter(Boolean);
        const w = V().pick(fp.elements.seed.value.trim(), ents, Math.max(1, Number(fp.elements.count.value) || 1));
        out.innerHTML = '<div class="mono-blk mt16">' + w.map((x) => '#' + (x.k + 1) + '  line ' + (x.index + 1) + '  ' + esc(x.entry)).join('<br>') + '</div><p class="src mt16">keccak256(entries joined by \\n) = ' + esc(V().keccakHex(ents.join('\n'))) + '</p>';
      } catch (er) { out.innerHTML = ck(false, 'Could not recompute', esc(er.message)); }
    });
    const raw = $('[data-raw]'), ro2 = $('[data-rc-out]');
    $('[data-rc]').addEventListener('click', () => { if (raw.value.trim()) rc(raw.value.trim(), ro2); });
    $('[data-rc-fresh]').addEventListener('click', async () => { try { const t = await (await fetch('/api/chain', { cache: 'no-store' })).text(); raw.value = t; rc(t, ro2); } catch (e) { ro2.innerHTML = ck(false, 'Engine not reachable', esc(e.message)); } });
    $('[data-rc-tamper]').addEventListener('click', () => { const v = raw.value; const i = v.search(/"block":\d/); if (i < 0) { SX.toast('Fetch a fresh /api/chain first'); return; } const j = i + 8; raw.value = v.slice(0, j) + (v[j] === '9' ? '8' : String(Number(v[j]) + 1)) + v.slice(j + 1); rc(raw.value, ro2); });
    signerBox(); pons(); team();
    SX.on('config', () => { pons(); team(); });
    // deep link: /verify#bind=qb_… or ?tx=
    const sp = new URLSearchParams(location.search);
    if (sp.get('tx')) { fr.elements.tx.value = sp.get('tx'); recover(sp.get('chain') || 'robinhood', sp.get('tx'), ro); }
    if (sp.get('bind')) { fb.elements.q.value = sp.get('bind'); bind(sp.get('bind'), bo); }
    // toc-ish: highlight nothing; reveal
    SX.motion();
  });
})();
