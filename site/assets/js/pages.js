/* SPYNX content pages (roadmap, token, 404, docs): reveals, docs "Run it live" (same-origin engine), live signer, TOC highlight. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$;
  function run(b) {
    const out = b.closest('.ep__bd, .blk').querySelector('[data-resp]'); if (!out) return;
    out.hidden = false; out.textContent = '…';
    const body = b.dataset.body;
    const t0 = performance.now();
    fetch(b.dataset.run, body ? { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body } : { headers: { accept: 'application/json' } })
      .then(async (r) => {
        const txt = await r.text(); let pretty = txt;
        try { pretty = JSON.stringify(JSON.parse(txt), null, 2); } catch (e) {}
        out.textContent = '// ' + r.status + ' · ' + Math.round(performance.now() - t0) + ' ms\n' + (pretty.length > 6000 ? pretty.slice(0, 6000) + '\n… (' + (pretty.length - 6000) + ' more characters)' : pretty);
      }).catch((e) => { out.textContent = '// ' + e.message; });
  }
  SX.ready(() => {
    SX.motion();
    document.addEventListener('click', (e) => { const b = e.target.closest('[data-run]'); if (b) { e.preventDefault(); run(b); } });
    const ds = $('[data-dsigner]');
    if (ds) SX.api('/api/health', { ttl: 60000 }).then((h) => { ds.textContent = SX.fmt.short(h.signer, 6); ds.title = h.signer; }).catch(() => { ds.textContent = 'see /api/health'; });
    const toc = $$('.toc a');
    if (toc.length && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => { es.forEach((x) => { if (x.isIntersecting) toc.forEach((a) => a.classList.toggle('is-on', a.getAttribute('href') === '#' + x.target.id)); }); }, { rootMargin: '-30% 0px -60% 0px' });
      $$('.blk[id]').forEach((b) => io.observe(b));
    }
  });
})();
