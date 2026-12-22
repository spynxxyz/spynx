/* SPYNX /registry: public Q-Bind list (GET /api/registry), each row re-verified in this browser on open (kit/verify.js). */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt;
  const V = () => window.SpynxVerify;
  let cursor = null, signer = null, items = [];
  const ck = (ok, t, s) => '<div class="check ' + (ok ? 'is-ok' : 'is-bad') + '"><i>' + (ok ? '✓' : '✗') + '</i><span>' + t + (s ? '<small>' + s + '</small>' : '') + '</span></div>';
  const row = (b) => '<tr class="is-click" data-id="' + esc(b.id) + '"><td><span class="addr__t">' + esc(b.id) + '</span></td><td>' + SX.addr(b.wallet, { href: '/scan/' + b.wallet }) + '</td><td class="r"><a class="lnk" href="' + esc(SX.explorer('block', b.block)) + '" target="_blank" rel="noopener">' + esc(F.int(b.block)) + '</a></td><td>' + esc(b.issued) + '</td><td>' + esc(F.agoL(b.accepted)) + '</td><td>' + esc(F.short(b.pqPubSha3, 6)) + '</td><td class="r"><span class="chip chip--mute">verify</span></td></tr>';
  async function load(more) {
    const box = $('[data-rows]'), mb = $('[data-more]');
    if (!more) box.innerHTML = SX.skel(5, [140, 160, 90, 150, 80, 100]);
    try {
      const d = await SX.api('/api/registry?limit=50' + (more && cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { ttl: 0 });
      cursor = d.nextCursor; items = more ? items.concat(d.items || []) : d.items || [];
      $('[data-total]').textContent = F.int(d.total);
      $('[data-rmeta]').textContent = F.int(d.total) + ' total · read ' + F.utc(d.ts);
      box.innerHTML = items.length ? '<div class="tbl-wrap"><table class="tbl rg"><thead><tr><th>Binding</th><th>Wallet</th><th class="r">Block</th><th>Issued (UTC)</th><th>Accepted</th><th>Key sha3</th><th></th></tr></thead><tbody>' + items.map(row).join('') + '</tbody></table></div>'
        : '<div class="pnl__bd">' + SX.empty('No bindings yet', 'Be the first: <a class="lnk" href="/app#bind">bind your wallet</a>. It takes two signatures and no gas.', 'bind') + '</div>';
      mb.hidden = !cursor;
      const h = location.hash.slice(1); if (/^qb_[0-9a-f]{20}$/.test(h)) open(h);
    } catch (e) { SX.fail(box, e, () => load(more)); }
  }
  async function open(id) {
    let tr = $('tr[data-id="' + id + '"]');
    const ex = $('tr.rg__x[data-for="' + id + '"]'); if (ex) { ex.remove(); if (tr) tr.classList.remove('is-open'); return; }
    if (!tr) { // not on this page: show it on top
      const tb = $('.rg tbody'); if (!tb) return;
      tb.insertAdjacentHTML('afterbegin', '<tr class="is-click" data-id="' + esc(id) + '"><td colspan="7"><span class="addr__t">' + esc(id) + '</span></td></tr>'); tr = $('tr[data-id="' + id + '"]');
    }
    tr.classList.add('is-open');
    tr.insertAdjacentHTML('afterend', '<tr class="rg__x" data-for="' + esc(id) + '"><td colspan="7">' + SX.skel(3, [300]) + '</td></tr>');
    const cell = $('tr.rg__x[data-for="' + id + '"] td');
    try {
      if (!signer) { const h = await SX.api('/api/health', { ttl: 60000 }); signer = String(h.signer || '').toLowerCase(); }
      const d = await SX.api('/api/bind/' + id, { ttl: 60000 });
      const b = d.binding, v = V().bind(b), st = V().statement(b.bindingReceipt || {}, signer);
      cell.innerHTML = '<div class="g2"><div><div class="mono-blk" style="white-space:pre-wrap">' + esc(b.message) + '</div><p class="src mt16">' + esc(b.claim) + '</p></div><div>' +
        ck(v.walletSigValid, 'Wallet signature recovers to ' + esc(F.short(b.wallet, 6)), esc(F.short(b.walletSig, 12))) + ck(v.pqPubHashMatch, 'sha3-256(ML-DSA-65 public key) matches', esc(b.pqPubSha3)) +
        ck(v.pqSigValid, 'ML-DSA-65 signature verifies', '3,309 B over the exact message') + ck(st.valid && st.data && st.data.messageKeccak === V().keccakHex(b.message), 'Engine receipt signed by ' + esc(F.short(signer, 6)), 'accepted ' + esc(F.iso(b.accepted))) +
        '<div class="row-acts mt16" style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn--sm" type="button" data-copy="' + esc(SX.shareBase() + '/registry#' + b.id) + '">' + SX.icon('copy') + '<span class="copy__t">Copy link</span></button><a class="btn btn--sm btn--ghost" href="/verify?bind=' + esc(b.id) + '#bind">Open in verify</a></div></div></div>';
    } catch (e) { SX.fail(cell, e, () => { $('tr.rg__x[data-for="' + id + '"]').remove(); open(id); }); }
  }
  SX.ready(() => {
    load();
    document.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('a,button')) open(tr.dataset.id); });
    $('[data-more] button').addEventListener('click', () => load(true));
    addEventListener('hashchange', () => { const h = location.hash.slice(1); if (/^qb_[0-9a-f]{20}$/.test(h) && !$('tr.rg__x[data-for="' + h + '"]')) open(h); });
    SX.motion();
  });
})();
