/* SPYNX terminal · Q-Bind. ML-DSA-65 (FIPS 204, @noble/post-quantum 0.8.0) keypair made in this browser; the secret file is
   downloaded by the user and never sent. Exact message (kit/verify.js bindMessage) → wallet personal_sign → ML-DSA-65 sign
   → both checked here → POST /api/bind → signed receipt checked here. Every step is explained before the user acts. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, W = window.SW, A = window.SXApp;
  const hex = (b) => window.SpynxRecover.bytesToHex(b);
  const LINES = ['fixed header: what this is and its version', 'your wallet, lowercase', 'Robinhood Chain id', 'the post-quantum algorithm (NIST FIPS 204)', 'sha3-256 of your ML-DSA-65 public key', 'a real recent block: proves “no earlier than”', 'when you built it, UTC'];

  A.panes.bind = (el, arg, c) => {
    const S = { step: 0, kp: null, fp: null, saved: false, msg: null, built: 0, block: null, wsig: null, psig: null, res: null };
    const lay = () => '<div class="g21"><div class="steps" data-steps></div><div class="col">' +
      '<div class="pnl pnl--br"><div class="pnl__hd"><h3>What a Q-Bind proves</h3></div><div class="pnl__bd"><p class="hint">Two signatures over one message: one by your wallet key (secp256k1, the kind a quantum computer could one day break) and one by a fresh <b>ML-DSA-65</b> key (built to resist it). The message names a real Robinhood block, and the engine signs a receipt with its own time.</p>' +
        '<div class="mono-blk mono-blk--txt mt16">Whoever controlled this wallet and this ML-DSA-65 key signed this message no earlier than block N and no later than the receipt time.</div>' +
        '<p class="hint mt16"><b>What it does not do:</b> it does not move funds, does not change your wallet, and does not make the wallet itself quantum-safe. It is a public, timestamped statement you can point to if a post-quantum migration ever asks who controlled a wallet before Q-Day.</p></div></div>' +
      '<div class="pnl"><div class="pnl__hd"><h3>Your bindings</h3><span class="sp"></span><a class="lnk" href="/registry">registry →</a></div><div class="pnl__bd" data-mine></div></div></div></div>';
    if (!W.connected()) {
      el.innerHTML = '<div class="pnl pnl--br" style="padding:24px;margin-bottom:16px"><span class="eyebrow"><b>Needs</b> a connected wallet</span><h2 style="font-size:24px;letter-spacing:-.03em;margin-top:12px">Connect the wallet you want to bind.</h2><p class="hint" style="margin-top:8px;max-width:620px">Connecting shares your address only. The wallet signature comes later, in step 3, after you have read the exact message.</p><div class="row-acts mt16"><button class="btn btn--q" type="button" data-wallet data-label="Connect wallet">' + SX.icon('wallet') + '<span class="connect__t">Connect wallet</span></button><a class="btn btn--ghost" href="/registry">Browse the registry</a></div></div>' + lay();
      S.step = -1; paintSteps(); mine(); c.on('wallet', () => { if (W.connected()) { A.cur = null; A.fromPath(); } }); return;
    }
    el.innerHTML = lay();
    paintSteps(); mine();
    c.on('wallet', (d) => { if (d.type === 'logout' || d.type === 'account') { A.cur = null; A.fromPath(); } });

    function paintSteps() {
      const box = $('[data-steps]', el);
      const DONE = [S.fp ? 'key ' + F.short(S.fp, 8) + ' · file saved' : '', S.block ? 'block ' + F.int(S.block.n) + ' · ' + (S.msg ? S.msg.split('\n')[6].slice(8) : '') : '', S.wsig ? 'signed · recovers to ' + F.short(W.addr) : '', S.psig ? 'ML-DSA-65 · 3,309 B · verified here' : ''];
      const st = (i, t, sub, body) => '<div class="step ' + (S.step === i ? 'is-on' : S.step > i ? 'is-ok' : 'is-off') + '" data-step="' + i + '"><div class="step__hd"><span class="step__n">' + (S.step > i ? '✓' : i + 1) + '</span><div class="step__t">' + t + '<small>' + esc(S.step > i && DONE[i] ? DONE[i] : sub) + '</small></div></div><div class="step__bd">' + (S.step === i || (i === 4 && S.step === 5) ? body : '') + '</div></div>';
      const fp = S.fp ? '<code>' + esc(S.fp.slice(0, 18)) + '…' + esc(S.fp.slice(-6)) + '</code>' : '';
      box.innerHTML =
        st(0, 'Make a post-quantum key', 'ML-DSA-65, generated in this browser. Nothing is sent.',
          !S.kp ? '<p class="hint">Press the button and your browser creates a fresh ML-DSA-65 keypair with its own secure random generator (<code>crypto.getRandomValues</code>). The <b>secret key never leaves this page</b>: you download it as a file and keep it offline. You can also reuse a key file you made before.</p><div class="row-acts"><button class="btn btn--q" type="button" data-gen>' + SX.icon('key') + 'Generate ML-DSA-65 key</button><label class="btn btn--ghost">' + SX.icon('doc') + 'Load a key file<input type="file" accept="application/json,.json" data-load hidden></label></div>'
            : '<div class="kgen"><div><b>1,952 B</b><span>public key</span></div><div><b>4,032 B</b><span>secret key (stays here)</span></div><div><b>' + fp + '</b><span>sha3-256(public key)</span></div></div>' +
              '<div class="row-acts"><button class="btn btn--pri" type="button" data-dl>' + SX.icon('download') + 'Download secret key file</button><label class="ckb"><input type="checkbox" data-saved' + (S.saved ? ' checked' : '') + '> I saved the file. SPYNX never sees it and cannot recover it.</label></div>' +
              '<div class="row-acts"><button class="btn btn--q" type="button" data-next1' + (S.saved ? '' : ' disabled') + '>Continue ' + SX.icon('arrow') + '</button><button class="btn btn--ghost btn--sm" type="button" data-reset>Make a different key</button></div>') +
        st(1, 'Build the exact message', 'Seven lines, read them before anything is signed.',
          S.msg ? '<div class="msg">' + S.msg.split('\n').map((l, i) => '<div><span>' + esc(l) + '</span><em>' + esc(LINES[i]) + '</em></div>').join('') + '</div>' +
            '<p class="hint">Line endings are <code>\\n</code>, no trailing newline, UTF-8. The block must still be at most 30 minutes old when you submit, and the time within 10 minutes of the engine clock, so finish the next steps soon.</p>' +
            '<div class="row-acts"><button class="btn btn--q" type="button" data-next2>The message is right ' + SX.icon('arrow') + '</button><button class="btn btn--ghost btn--sm" type="button" data-rebuild>' + SX.icon('refresh') + 'Use a newer block</button><button class="btn btn--ghost btn--sm" type="button" data-copy="' + esc(S.msg) + '">' + SX.icon('copy') + '<span class="copy__t">Copy</span></button></div>'
            : '<p class="hint">Reading the latest Robinhood block…</p>') +
        st(2, 'Sign with your wallet', 'EIP-191 personal_sign. A signature, not a transaction.',
          '<p class="hint">Your wallet will show exactly the seven lines above. Signing costs <b>no gas</b>, moves <b>nothing</b> and approves <b>nothing</b>. If your wallet shows anything else (a transaction, an amount, an approval), reject it.</p>' +
          (S.wsig ? '<div class="check is-ok"><i>✓</i><span>Wallet signature received and checked here: it recovers to ' + esc(F.short(W.addr, 6)) + '.<small>' + esc(F.short(S.wsig, 14)) + '</small></span></div>' : '<div class="row-acts"><button class="btn btn--q" type="button" data-wsign>' + SX.icon('wallet') + 'Sign the message in ' + esc((W.wallet && W.wallet.name) || 'your wallet') + '</button></div><div data-werr></div>')) +
        st(3, 'Sign with the post-quantum key', 'ML-DSA-65 signs the same bytes, in this browser.',
          '<p class="hint">Your ML-DSA-65 secret key signs the same UTF-8 bytes (pure ML-DSA, empty context, FIPS 204). It takes a fraction of a second and nothing is sent. Then both signatures are checked here before anything leaves the page.</p><div class="row-acts"><button class="btn btn--q" type="button" data-psign>' + SX.icon('key') + 'Sign with ML-DSA-65</button></div>') +
        st(4, 'Publish to the registry', 'The engine checks both signatures and the block, then signs a receipt.',
          S.res ? receipt() : '<div data-local></div><p class="hint">Sent: the message, the wallet signature, the ML-DSA-65 <b>public</b> key and its signature. <b>Not sent:</b> your secret key file. The binding becomes public in the registry, where anyone can re-verify both signatures.</p><div class="row-acts"><button class="btn btn--q" type="button" data-post>' + SX.icon('bind') + 'Publish my Q-Bind</button></div><div data-perr></div>');
      wire(box);
      if (S.psig && !S.res) localChecks();
    }
    function wire(box) {
      const on = (sel, fn) => { const b = $(sel, box); if (b) b.addEventListener('click', fn); };
      on('[data-gen]', async () => { const b = $('[data-gen]', box); b.classList.add('is-busy'); await SX.sleep(30); const kp = window.SXC.ml_dsa65.keygen(); setKey(kp.publicKey, kp.secretKey); });
      const ld = $('[data-load]', box);
      if (ld) ld.addEventListener('change', async () => {
        const f = ld.files && ld.files[0]; if (!f) return;
        try {
          const j = JSON.parse(await f.text());
          if (j.alg !== 'ML-DSA-65' || !j.publicKey || !j.secretKey) throw new Error('not a SPYNX ML-DSA-65 key file');
          const pk = window.SpynxRecover.hexToBytes(j.publicKey), sk = window.SpynxRecover.hexToBytes(j.secretKey);
          if (pk.length !== 1952 || sk.length !== 4032) throw new Error('wrong key sizes');
          const t = new TextEncoder().encode('spynx key check'); if (!window.SXC.ml_dsa65.verify(window.SXC.ml_dsa65.sign(t, sk), t, pk)) throw new Error('the secret key does not match the public key');
          setKey(pk, sk); S.saved = true; paintSteps();
        } catch (e) { SX.toast('Could not load the key file: ' + e.message); }
      });
      on('[data-dl]', () => {
        const j = { kind: 'spynx-pq-key', v: 1, alg: 'ML-DSA-65', standard: 'NIST FIPS 204', library: '@noble/post-quantum 0.8.0', wallet: W.addr, pqPubSha3: S.fp, created: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          warning: 'SECRET. Anyone with this file can sign as this post-quantum key. SPYNX never received it and cannot recover it. Keep it offline.', publicKey: hex(S.kp.pub), secretKey: hex(S.kp.sec) };
        A.download('spynx-pq-key-' + W.addr.slice(2, 8) + '-' + S.fp.slice(2, 10) + '.json', JSON.stringify(j, null, 2));
        SX.toast('Key file downloaded. Keep it offline.');
      });
      const sv = $('[data-saved]', box); if (sv) sv.addEventListener('change', () => { S.saved = sv.checked; const n = $('[data-next1]', box); if (n) n.disabled = !S.saved; });
      on('[data-reset]', () => { S.kp = null; S.fp = null; S.saved = false; S.step = 0; paintSteps(); });
      on('[data-next1]', () => { S.step = 1; build(); });
      on('[data-rebuild]', () => build());
      on('[data-next2]', () => { S.step = 2; paintSteps(); });
      on('[data-wsign]', wsign);
      on('[data-psign]', psign);
      on('[data-post]', post);
    }
    function setKey(pub, sec) { S.kp = { pub, sec }; S.fp = window.SpynxVerify.sha3hex(pub); S.saved = false; paintSteps(); }
    async function build() {
      S.msg = null; S.wsig = null; S.psig = null; paintSteps();
      try {
        const ch = await SX.api('/api/chain', { ttl: 0 });
        if (!c.alive()) return;
        S.block = { n: ch.block, h: ch.blockHash };
        S.built = Date.now();
        S.msg = window.SpynxVerify.bindMessage({ wallet: W.addr, pqPubSha3: S.fp, block: ch.block, blockHash: ch.blockHash, issued: Math.floor(Date.now() / 1000) });
        window.SpynxVerify.parseBind(S.msg);
      } catch (e) { SX.toast('Could not read the latest block: ' + e.message); S.step = 0; }
      paintSteps();
    }
    const stale = () => Date.now() - S.built > 8 * 60000;
    async function wsign() {
      const er = $('[data-werr]', el);
      if (stale()) { er.innerHTML = '<div class="wmsg is-err">The message is more than 8 minutes old. Build it again with a newer block.</div>'; S.step = 1; setTimeout(build, 900); return; }
      const b = $('[data-wsign]', el); b.classList.add('is-busy');
      try {
        const sig = await W.sign(S.msg);
        const rec = window.SpynxRecover.personal(S.msg, sig);
        if (rec !== W.addr) throw new Error('The signature recovers to ' + rec + ', not to your wallet. Your wallet may have signed something else.');
        S.wsig = sig; S.step = 3; paintSteps();
      } catch (e) {
        b.classList.remove('is-busy');
        const rej = e && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || ''));
        er.innerHTML = '<div class="wmsg is-err">' + esc(rej ? 'You cancelled in your wallet. Nothing was signed.' : e.message || 'The wallet did not sign.') + '</div>';
      }
    }
    async function psign() {
      const b = $('[data-psign]', el); b.classList.add('is-busy'); await SX.sleep(30);
      S.psig = window.SXC.ml_dsa65.sign(new TextEncoder().encode(S.msg), S.kp.sec);
      S.step = 4; paintSteps();
    }
    function localChecks() {
      const box = $('[data-local]', el); if (!box) return;
      const v = window.SpynxVerify.bind({ message: S.msg, walletSig: S.wsig, pqPub: hex(S.kp.pub), pqSig: hex(S.psig) });
      const ck = (ok, t, s) => '<div class="check ' + (ok ? 'is-ok' : 'is-bad') + '"><i>' + (ok ? '✓' : '✗') + '</i><span>' + t + '<small>' + s + '</small></span></div>';
      box.innerHTML = ck(v.walletSigValid, 'Wallet signature recovers to the wallet line', esc(v.recovered || '')) + ck(v.pqPubHashMatch, 'sha3-256(public key) matches line 5', esc(S.fp)) + ck(v.pqSigValid, 'ML-DSA-65 signature verifies (3,309 B)', 'kit/verify.js · @noble/post-quantum 0.8.0');
    }
    async function post() {
      const er = $('[data-perr]', el), b = $('[data-post]', el);
      if (Date.now() - S.built > 9 * 60000) { er.innerHTML = '<div class="wmsg is-err">Too much time passed since the message was built (the engine accepts ±10 minutes). Start again from step 2; your key stays.</div>'; S.step = 1; S.wsig = null; S.psig = null; setTimeout(build, 1200); return; }
      b.classList.add('is-busy');
      try {
        S.res = await SX.api('/api/bind', { method: 'POST', body: { message: S.msg, walletSig: S.wsig, pqPub: hex(S.kp.pub), pqSig: hex(S.psig), wallet: W.addr } });
        S.step = 5; paintSteps(); mine();
      } catch (e) {
        b.classList.remove('is-busy');
        const hint = { stale_issued: 'Build the message again (step 2).', old_block: 'Build the message again with a newer block (step 2).', bad_block: 'Build the message again (step 2).', too_many: 'This wallet has the maximum of 20 bindings.' }[e.code] || '';
        er.innerHTML = '<div class="wmsg is-err">' + esc(e.message) + (hint ? ' ' + esc(hint) : '') + '</div>';
      }
    }
    function receipt() {
      const r = S.res, bd = r.binding || {}, rc = r.bindingReceipt || bd.bindingReceipt || {};
      const chk = window.SpynxVerify.statement(rc, A.signer || rc.signer);
      return '<div class="rcpt"><span class="chip chip--up" style="justify-self:start"><i></i>' + (r.existing ? 'already in the registry' : 'bound') + '</span><h4>' + esc(bd.claim || '') + '</h4>' +
        '<dl class="kv"><div><dt>Binding id</dt><dd>' + esc(r.id) + '</dd></div><div><dt>Robinhood block</dt><dd>' + esc(F.int(bd.block)) + '</dd></div><div><dt>Accepted</dt><dd>' + esc(F.iso(bd.accepted)) + '</dd></div><div><dt>Receipt signer</dt><dd>' + SX.addr(rc.signer) + '</dd></div>' +
        '<div><dt>Receipt signature</dt><dd class="' + (chk.valid ? 'ok' : 'bad') + '">' + (chk.valid ? '✓ checked here' : '✗ ' + esc(chk.reason || 'does not match')) + '</dd></div></dl>' +
        '<div class="row-acts"><a class="btn btn--q btn--sm" href="/registry#' + esc(r.id) + '">Open in registry</a><button class="btn btn--sm" type="button" data-rdl>' + SX.icon('download') + 'Download receipt</button></div>' +
        '<p class="src">Keep your secret key file and this receipt together. Anyone can re-check the binding on <a href="/verify#bind">/verify</a>.</p></div>';
    }
    c.dom(el, 'click', (e) => { if (e.target.closest('[data-rdl]') && S.res) A.download('spynx-qbind-' + S.res.id + '.json', JSON.stringify({ binding: S.res.binding, bindingReceipt: S.res.bindingReceipt }, null, 2)); });
    async function mine() {
      const box = $('[data-mine]', el); if (!box) return;
      if (!W.connected()) { box.innerHTML = '<p class="hint">Connect to see the bindings of your wallet.</p>'; return; }
      box.innerHTML = SX.skel(2, [160, 80]);
      try {
        const d = await SX.api('/api/bind/' + W.addr, { ttl: 0 });
        if (!c.alive()) return;
        box.innerHTML = d.bound ? (d.bindings || []).map((b) => '<div class="check is-ok"><i>✓</i><span><a class="lnk" href="/registry#' + esc(b.id) + '">' + esc(b.id) + '</a> · block ' + esc(F.int(b.block)) + '<small>' + esc(b.issued) + ' · key ' + esc(F.short(b.pqPubSha3, 8)) + '</small></span></div>').join('') : SX.empty('None yet', 'Your first Q-Bind appears here.', 'bind');
      } catch (e) { SX.fail(box, e, mine); }
    }
  };
})();
