/* SPYNX terminal · Q-Seed (hourly pulse: QRNG bytes ‖ Robinhood block hash ‖ previous seed, keccak256, signed, chained) and
   Fair Pick (deterministic draw anyone can recompute). Every pulse shown is re-checked in this browser with kit/verify.js. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, A = window.SXApp;
  const V = () => window.SpynxVerify;

  A.panes.seed = (el, arg, c) => {
    el.innerHTML = '<div class="g21"><div class="col"><div class="pnl pnl--br" data-pulse>' + SX.skel(4, [80, 380, 200]) + '</div>' +
      '<div class="pnl"><div class="pnl__hd"><h3>The chain</h3><span class="sp"></span><span class="pnl__meta" data-cmeta>—</span></div><div class="pnl__bd"><div class="chainv" data-chain>' + SX.skel(1, [600]) + '</div></div></div>' +
      '<div class="pnl" id="pick"><div class="pnl__hd"><h3>Fair Pick</h3><span class="sp"></span><span class="pnl__meta">recomputable draw</span></div><div class="pnl__bd"><form data-pick class="col" style="gap:12px">' +
        '<div class="g2"><label class="field"><span class="lbl">Pulse</span><select class="sel" name="n" style="height:40px" data-pn><option value="">latest</option></select></label><label class="field"><span class="lbl">Winners</span><input class="inp" name="count" type="number" min="1" max="1000" value="1" style="height:40px"></label></div>' +
        '<label class="field"><span class="lbl" data-from>Entries · one per line, order matters</span><textarea class="inp" name="entries" rows="7" spellcheck="false" placeholder="0xabc…&#10;alice&#10;bob" style="height:auto;padding:12px 14px;line-height:1.5"></textarea></label>' +
        '<div class="row-acts"><button class="btn btn--q" type="submit">' + SX.icon('dice') + 'Draw in this browser</button><button class="btn btn--ghost" type="button" data-eng>Ask the engine too</button><span class="hint" data-cnt></span></div></form><div data-win class="mt16"></div></div></div></div>' +
      '<div class="col"><div class="pnl"><div class="pnl__hd"><h3>Checked in your browser</h3></div><div class="pnl__bd" data-checks>' + SX.skel(3, [200]) + '</div></div>' +
      '<div class="pnl"><div class="pnl__hd"><h3>How a pulse is made</h3></div><div class="pnl__bd"><div class="mono-blk">seed = keccak256(qrng ‖ blockHash ‖ prevSeed)</div><p class="hint mt16" data-how>32 random bytes from a public quantum random number generator, the hash of the latest Robinhood Chain block, and the previous seed. Pulse 0 starts from 32 zero bytes. The engine signs each pulse (EIP-191) and keeps the chain.</p><p class="hint mt16"><b>Lazy, on purpose:</b> a pulse is created at the first request of each UTC hour. An hour with no visitors, or with the QRNG down, has no pulse. It is never filled with pseudo-random bytes.</p><p class="src mt16" data-src></p></div></div>' +
      '<div class="pnl"><div class="pnl__hd"><h3>Next hour</h3></div><div class="pnl__bd"><div class="stat"><span class="stat__v num" data-next>—</span><span class="stat__s">until the next UTC hour opens a new pulse slot</span></div><div data-miss class="mt16"></div></div></div></div></div>';
    let latest = null, signer = null, pulses = [];
    const pre = (() => { try { const x = JSON.parse(sessionStorage.getItem('sx:pick') || 'null'); sessionStorage.removeItem('sx:pick'); return x; } catch (e) { return null; } })();
    const f = $('[data-pick]', el);
    if (pre && pre.entries) { f.elements.entries.value = pre.entries.join('\n'); $('[data-from]', el).textContent = 'Entries · ' + pre.from; setTimeout(() => $('#pick').scrollIntoView({ behavior: 'smooth', block: 'start' }), 400); }
    const count = () => { const n = f.elements.entries.value.split('\n').map((x) => x.trim()).filter(Boolean).length; $('[data-cnt]', el).textContent = n + ' entr' + (n === 1 ? 'y' : 'ies'); return n; };
    count(); c.dom(f.elements.entries, 'input', count);

    async function load() {
      try {
        const [s, h] = await Promise.all([SX.api('/api/seed/latest', { ttl: 20000 }), A.getSigner()]);
        if (!c.alive()) return;
        signer = h || s.signer; latest = s;
        const p = s.pulse;
        $('[data-src]', el).innerHTML = 'QRNG: ' + esc(s.qrngSource || (p && p.qrngSource) || '') + ' · <a href="https://lfdr.de/QRNG/" target="_blank" rel="noopener">operator page</a>';
        if (!p) { $('[data-pulse]', el).innerHTML = '<div class="pnl__bd">' + SX.empty('No pulse yet', 'The first pulse is made by the first request of an hour with the QRNG up.', 'seed') + '</div>'; return; }
        $('[data-pulse]', el).innerHTML = '<div class="pulse"><div class="pulse__orb"></div><div style="min-width:0"><div class="pulse__n">PULSE #' + esc(p.n) + ' · ' + esc(p.hour) + (s.currentHourHasPulse ? ' · <span class="up">this hour</span>' : '') + A.exBadge(s) + '</div><div class="pulse__seed">' + esc(p.seed) + '</div>' +
          '<div class="pulse__m"><span>block <a class="lnk" href="' + esc(SX.explorer('block', p.block)) + '" target="_blank" rel="noopener">' + esc(F.int(p.block)) + '</a></span><span>qrng ' + esc(F.short(p.qrngHex, 8)) + '</span><span>prev ' + esc(F.short(p.prevSeed, 6)) + '</span><span>signed ' + esc(F.utc(p.createdAt)) + '</span></div>' +
          '<div class="row-acts mt16"><button class="btn btn--sm" type="button" data-copy="' + esc(p.seed) + '">' + SX.icon('copy') + '<span class="copy__t">Copy seed</span></button><button class="btn btn--sm btn--ghost" type="button" data-pjson>' + SX.icon('download') + 'Pulse JSON</button><a class="btn btn--sm btn--ghost" href="/verify#seed">Verify page</a></div></div></div>';
        const pj = $('[data-pjson]', el); pj.addEventListener('click', () => A.download('spynx-q-seed-' + p.n + '.json', JSON.stringify(p, null, 2)));
        const sel = $('[data-pn]', el);
        if (sel.options.length <= 1) for (let i = p.n; i >= Math.max(0, p.n - 47); i--) { const o = document.createElement('option'); o.value = i; o.textContent = '#' + i + (i === p.n ? ' (latest)' : ''); sel.appendChild(o); }
        const miss = s.missedHours || [];
        $('[data-miss]', el).innerHTML = miss.length ? '<span class="lbl">Missed hours</span>' + miss.slice(0, 6).map((m) => '<div class="check is-bad"><i>–</i><span>' + esc(m.hour) + '<small>' + esc(m.error || 'no pulse') + ' · ' + esc(m.tries) + ' tries</small></span></div>').join('') : '<span class="src">No missed hours recorded.</span>';
        await chain(p);
      } catch (e) { if (c.alive()) SX.fail($('[data-pulse]', el), e, load); }
    }
    async function chain(p) {
      const from = Math.max(0, p.n - 11);
      let prev0 = null;
      try {
        const [r, pv] = await Promise.all([SX.api('/api/seed?from=' + from + '&to=' + p.n, { ttl: 30000 }), from > 0 ? SX.api('/api/seed/' + (from - 1), { ttl: 300000 }).catch(() => null) : Promise.resolve(null)]);
        if (!c.alive()) return;
        pulses = r.pulses || []; prev0 = pv && pv.pulse;
      } catch (e) { pulses = [p]; }
      let ok = 0;
      const rows = pulses.map((q, i) => {
        const prev = i ? pulses[i - 1] : prev0;
        const v = V().pulse(q, prev, signer);
        if (v.valid) ok++;
        return { q, v };
      });
      $('[data-chain]', el).innerHTML = rows.map((x, i) => (i ? '<span class="chainv__l' + (x.v.linkMatch === false ? ' is-bad' : '') + '"></span>' : '') + '<div class="chainv__b"><b>#' + esc(x.q.n) + ' ' + (x.v.valid ? '<span class="up">✓</span>' : '<span class="down">✗</span>') + '</b>' + esc(x.q.hour.slice(5, 16).replace('T', ' ')) + '<br>' + esc(F.short(x.q.seed, 6)) + '</div>').join('');
      const ch = $('[data-chain]', el); ch.scrollLeft = ch.scrollWidth;
      $('[data-cmeta]', el).innerHTML = ok === rows.length ? '<span class="up">' + ok + '/' + rows.length + ' verified here</span>' : '<span class="down">' + ok + '/' + rows.length + ' verified</span>';
      const last = rows[rows.length - 1];
      if (last) {
        const v = last.v, ck = (o, t, s) => '<div class="check ' + (o ? 'is-ok' : o === null ? '' : 'is-bad') + '"><i>' + (o ? '✓' : o === null ? '·' : '✗') + '</i><span>' + t + '<small>' + s + '</small></span></div>';
        $('[data-checks]', el).innerHTML = ck(v.seedMatch, 'seed = keccak256(qrng ‖ blockHash ‖ prevSeed)', 'recomputed: ' + esc(F.short(V().seedOf(last.q.qrngHex, last.q.blockHash, last.q.prevSeed), 10))) +
          ck(v.sigValid, 'Signed by the SPYNX engine key', esc(F.short(signer || '', 8)) + ' · EIP-191 over the canonical statement') +
          ck(v.linkMatch, last.q.n === 0 ? 'Pulse 0 starts from 32 zero bytes' : 'prevSeed = seed of pulse #' + (last.q.n - 1), esc(F.short(last.q.prevSeed, 10))) +
          '<p class="src mt16">kit/verify.js, the same file the engine runs. <a href="/verify#seed">Recompute any pulse →</a></p>';
      }
    }
    c.every(1000, () => { if (latest && latest.nextHourAt) $('[data-next]', el).textContent = F.countdown(latest.nextHourAt - Date.now() / 1000); }, true);
    c.every(60000, load);
    load();

    const draw = (n) => {
      const ents = f.elements.entries.value.split('\n').map((x) => x.trim()).filter(Boolean);
      const cnt = Math.max(1, Math.min(1000, Number(f.elements.count.value) || 1));
      if (!ents.length) { SX.toast('Add at least one entry'); return null; }
      if (ents.length > 10000) { SX.toast('At most 10,000 entries'); return null; }
      const pn = f.elements.n.value === '' ? (latest && latest.pulse && latest.pulse.n) : Number(f.elements.n.value);
      return { ents, cnt: Math.min(cnt, ents.length), pn };
    };
    const show = async (d, engine) => {
      const out = $('[data-win]', el);
      out.innerHTML = SX.skel(2);
      try {
        let seed = null, pulse = null;
        if (d.pn === (latest && latest.pulse && latest.pulse.n)) { pulse = latest.pulse; }
        else { const r = await SX.api('/api/seed/' + d.pn, { ttl: 300000 }); pulse = r.pulse; }
        seed = pulse.seed;
        const w = V().pick(seed, d.ents, d.cnt);
        const ek = V().keccakHex(d.ents.join('\n'));
        let eng = '';
        if (engine) {
          try {
            const r = await SX.api('/api/pick', { method: 'POST', body: { n: pulse.n, entries: d.ents, count: d.cnt } });
            const same = JSON.stringify(r.winners.map((x) => x.index)) === JSON.stringify(w.map((x) => x.index)) && r.entriesKeccak === ek;
            eng = '<div class="check ' + (same ? 'is-ok' : 'is-bad') + '"><i>' + (same ? '✓' : '✗') + '</i><span>' + (same ? 'The engine drew the same winners from the same list.' : 'The engine result differs. Trust the browser result and report it.') + '<small>/api/pick · entriesKeccak ' + esc(F.short(r.entriesKeccak, 8)) + '</small></span></div>';
          } catch (e) { eng = '<div class="check is-bad"><i>!</i><span>The engine did not answer: ' + esc(e.message) + '</span></div>'; }
        }
        const res = { pulse: { n: pulse.n, hour: pulse.hour, seed, sig: pulse.sig, signer: pulse.signer }, entries: d.ents.length, entriesKeccak: ek, count: d.cnt, winners: w, formula: 'for k = 0..count-1: j = uint256(keccak256(seed ‖ uint32be(k))) mod remaining.length; winner = remaining.splice(j, 1)' };
        out.innerHTML = '<span class="lbl lab">Winners · pulse #' + esc(pulse.n) + '</span><div class="win">' + w.map((x) => '<div><b>#' + (x.k + 1) + '</b><span title="' + esc(x.entry) + '">' + esc(x.entry) + '</span><em>line ' + (x.index + 1) + '</em></div>').join('') + '</div>' +
          '<dl class="kv mt16"><div><dt>Seed</dt><dd>' + esc(F.short(seed, 10)) + '</dd></div><div><dt>Entries</dt><dd>' + esc(F.int(d.ents.length)) + '</dd></div><div><dt>keccak256(entries)</dt><dd>' + esc(F.short(ek, 10)) + '</dd></div></dl>' + eng +
          '<div class="row-acts mt16"><button class="btn btn--sm" type="button" data-wdl>' + SX.icon('download') + 'Result JSON</button><span class="src">Publish the list, the pulse number and this file; anyone gets the same winners.</span></div>';
        $('[data-wdl]', out).addEventListener('click', () => A.download('spynx-fair-pick-' + pulse.n + '.json', JSON.stringify(Object.assign(res, { list: d.ents }), null, 2)));
      } catch (e) { SX.fail(out, e, () => show(d, engine)); }
    };
    c.dom(f, 'submit', (e) => { e.preventDefault(); const d = draw(); if (d) show(d, false); });
    c.dom($('[data-eng]', el), 'click', () => { const d = draw(); if (d) show(d, true); });
  };
})();
