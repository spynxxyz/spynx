/* SPYNX terminal · Token Radar (any CA) and the $SPYNX panel (behind config.contractAddress).
   Holders list from Blockscout in the browser → engine /api/token?ca=&holders= (Pons truth panel read live, balances and
   exposure re-read on-chain). Candles + trades tape from GeckoTerminal's public API (CORS *) for the token's pool. */
(() => {
  'use strict';
  const SX = window.SX, $ = SX.$, $$ = SX.$$, esc = SX.esc, F = SX.fmt, C = SX.chain, A = window.SXApp;
  const GT = 'https://api.geckoterminal.com/api/v2/networks/robinhood';
  const gtCache = new Map();
  async function gt(path, ttl = 20000) {
    const hit = gtCache.get(path); if (hit && Date.now() - hit.t < ttl) return hit.v;
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 9000);
    try {
      const r = await fetch(GT + path, { headers: { accept: 'application/json' }, signal: ctl.signal });
      if (r.status === 429) throw Object.assign(new Error('GeckoTerminal is rate-limiting.'), { status: 429, retryAfter: 60 });
      if (r.status === 404) return null;
      if (!r.ok) throw Object.assign(new Error('GeckoTerminal answered ' + r.status + '.'), { status: r.status });
      const v = await r.json(); gtCache.set(path, { t: Date.now(), v }); return v;
    } finally { clearTimeout(tm); }
  }
  async function poolOf(ca, r) {
    const p = r && r.market && r.market.pair;
    if (p && /^0x[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$/.test(p)) return p.toLowerCase();
    try { const d = await gt('/tokens/' + ca + '/pools?page=1', 300000); const x = d && d.data && d.data[0]; return x ? x.attributes.address.toLowerCase() : null; } catch (e) { return null; }
  }

  /* ───────── pieces ───────── */
  function head(r, opt) {
    const p = r.pons || {};
    const art = r.artwork ? SX.art(r.artwork, r.symbol, 64) : '<span class="tok__ph" style="width:64px;height:64px">' + esc(String(r.symbol || '?').slice(0, 2)) + '</span>';
    return '<div class="pnl pnl--br tokhd"><div class="tokhd__art">' + art + '</div><div style="min-width:0"><div class="tokhd__n">' + esc(r.name || 'Unknown token') + '<small>$' + esc(r.symbol || '?') + '</small></div>' +
      '<div class="tokhd__m">' + (opt && opt.spynx ? '<a class="src" href="/#top">CA: top of the home page</a>' : SX.addr(r.ca, { kind: 'token', n: 6 })) +
        (p.isPons ? '<span class="chip ' + (p.stage === 'graduated' ? 'chip--up' : 'chip--cy') + '"><i></i>' + esc(p.stage || 'pons') + '</span><span class="chip chip--mute">Pons ' + esc(p.protocol || '') + '</span>' : p.isPons === false ? '<span class="chip chip--mute">not a Pons token</span>' : '<span class="chip chip--warn">Pons unreadable now</span>') +
        (r.holdersCount != null ? '<span class="src">' + esc(F.int(r.holdersCount)) + ' holders</span>' : '') + A.exBadge(r) + '</div></div>' +
      '<div class="tokhd__acts">' + A.watchBtn({ kind: 'token', id: r.ca, sym: r.symbol, name: r.name, art: r.artwork }) +
        (opt && opt.spynx ? '<a class="btn btn--q btn--sm" data-link="buy" href="#">Buy on Pons</a>' : p.url ? '<a class="btn btn--sm" href="' + esc(p.url) + '" target="_blank" rel="noopener">Pons ' + SX.icon('ext') + '</a>' : '') +
        (r.market && r.market.dexUrl ? '<a class="btn btn--sm btn--ghost" href="' + esc(r.market.dexUrl) + '" target="_blank" rel="noopener">' + (/geckoterminal/.test(r.market.dexUrl) ? 'GeckoTerminal' : 'DexScreener') + '</a>' : '') +
        '<button class="btn btn--sm btn--ghost" type="button" data-copy="' + esc(SX.shareBase() + (opt && opt.spynx ? '/app#token' : '/radar/' + r.ca)) + '">' + SX.icon('copy') + '<span class="copy__t">Share</span></button></div></div>';
  }
  function marketRow(r) {
    const m = r.market || {};
    const ch = (v) => '<span class="chg ' + (v > 0 ? 'up' : v < 0 ? 'down' : 'muted') + '">' + esc(F.pct(v, 2)) + '</span>';
    const tx = m.txns24h || {};
    // volume, liquidity and buys/sells are token totals over all pairs (sc says which); price and change come from the main pool
    const sc = SX.scope(m), mp = m.mainPool, mpn = mp ? (mp.name || SX.poolName(mp)) : '';
    const scS = sc ? '<span class="stat__s">' + esc(sc) + '</span>' : '<span class="stat__s">—</span>';
    const mtx = mp && mp.txns24h ? mp.txns24h : null;
    const note = mp && m.volScope && m.volScope !== 'main pool'
      ? '<p class="src mt16">Volume, liquidity and buys/sells: ' + esc(m.volScope === 'all pairs' ? 'summed over ' + (m.pairs === 1 ? 'its only Robinhood Chain pair' : 'all ' + m.pairs + ' Robinhood Chain pairs') + ' (DexScreener)' : 'all pools (GeckoTerminal token total)') +
        '. Price and change: main pool (' + esc(mpn) + ')' + (m.pairs > 1 ? ', which alone has ' + esc(F.usd(mp.vol24hUsd)) + ' volume · ' + esc(F.usd(mp.liquidityUsd)) + ' liquidity' + (mtx ? ' · ' + esc(F.int(mtx.buys)) + '/' + esc(F.int(mtx.sells)) + ' buys/sells' : '') : '') + '.</p>'
      : m.volScope === 'main pool' ? '<p class="src mt16">Only the main pool (' + esc(mpn) + ') was read so far; the total over all pairs follows within about two minutes.</p>' : '';
    return '<div class="stats mt16">' +
      '<div><span class="lbl">Price</span><span class="stat__v num" data-px>' + esc(F.usd(m.priceUsd)) + '</span><span class="stat__s">1h ' + ch(m.change1hPct) + ' · 24h ' + ch(m.change24hPct) + (mpn ? ' · main pool' : '') + '</span></div>' +
      '<div><span class="lbl">Market cap</span><span class="stat__v num">' + esc(F.usd(m.mcapUsd)) + '</span><span class="stat__s">supply ' + esc(F.compact(Number(r.totalSupply))) + (m.trades != null ? ' · ' + esc(F.int(m.trades)) + ' Pons trades' : '') + '</span></div>' +
      '<div><span class="lbl">Volume 24h</span><span class="stat__v num"' + (m.sources && m.sources.vol24h ? ' title="24 h volume from ' + esc(m.sources.vol24h) + (sc ? ', ' + esc(sc) : '') + '"' : '') + '>' + esc(F.usd(m.vol24hUsd)) + '</span>' + scS + '</div>' +
      '<div><span class="lbl">Liquidity</span><span class="stat__v num">' + esc(F.usd(m.liquidityUsd)) + '</span>' + scS + '</div>' +
      '<div><span class="lbl">Buys / sells 24h</span><span class="stat__v num"><span class="up">' + esc(F.int(tx.buys)) + '</span><small>/</small><span class="down">' + esc(F.int(tx.sells)) + '</span></span><span class="stat__s">' + (tx.buys != null && (tx.buys + tx.sells) ? esc(Math.round(tx.buys / (tx.buys + tx.sells) * 100)) + '% buys' + (sc ? ' · ' + esc(sc) : '') : 'no swaps counted') + '</span></div>' +
      '</div>' + note + (/browser/.test(Object.values(m.sources || {}).join(' ')) ? '<p class="src mt16">Market numbers read in your browser from ' + (/gecko/.test(m.sources.vol24h || m.sources.liquidity || '') ? 'GeckoTerminal' : 'DexScreener') + (m.readBy === 'stale' ? ' (the engine\'s copy was over 5 minutes old)' : ' (the engine was rate-limited this time)') + '; they are not part of the signed engine response.</p>' : m.ageSec > 120 ? '<p class="src mt16">Market numbers are the engine\'s last good read, ' + esc(Math.round(m.ageSec / 60)) + ' min old (DexScreener rate-limits the engine at times).</p>' : '');
  }

  function pons(r) {
    const p = r.pons || {};
    if (p.isPons === false) return '<div class="pnl"><div class="pnl__hd"><h3>Pons truth panel</h3></div><div class="pnl__bd">' + SX.empty('Not a Pons launch', esc(p.note || 'Pons does not list this token.'), 'radar') + '</div></div>';
    if (p.isPons == null) return '<div class="pnl"><div class="pnl__hd"><h3>Pons truth panel</h3></div><div class="pnl__bd">' + SX.empty('Pons did not answer', 'Settings are only shown when read live. Try again in a minute.', 'clock') + '</div></div>';
    const fr = p.feeRecipient || {}, q = p.quote || {}, bb = p.buyback || {}, so = p.socials || {};
    const row = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
    const soc = ['twitter', 'telegram', 'website', 'discord', 'farcaster'].filter((k) => so[k] && /^https?:\/\//.test(so[k])).map((k) => '<a class="lnk" href="' + esc(so[k]) + '" target="_blank" rel="noopener nofollow">' + esc(k) + '</a>').join(' · ');
    return '<div class="pnl pnl--br"><div class="pnl__hd"><i class="ldot"></i><h3>Pons truth panel</h3><span class="sp"></span><span class="pnl__meta">read ' + esc(F.utc(p.readAt)) + '</span></div><div class="pnl__bd"><dl class="kv">' +
      row('Stage', esc(p.stage || '—') + (p.graduatedAt ? ' <span class="dim">· ' + esc(F.date(p.graduatedAt)) + '</span>' : '')) +
      row('Pair / quote', esc(q.symbol || '—') + (q.isNative ? ' <span class="dim">native</span>' : q.address ? ' ' + SX.addr(q.address) : '')) +
      row('Creator tax', '<span class="' + (p.creatorTaxBps ? 'warn' : 'up') + '">' + esc(F.bps(p.creatorTaxBps || 0)) + '</span>') +
      row('Fee recipient', esc(fr.type || '—') + (fr.address ? ' ' + SX.addr(fr.address) : '')) +
      row('Deployer', SX.addr(p.deployer, { href: p.deployer ? '/scan/' + p.deployer : null })) +
      row('Buyback', bb.enabled ? 'on' + (bb.lockedPct != null ? ' · ' + esc(bb.lockedPct) + '% locked' : '') : 'off') +
      (p.stage === 'curve' ? row('Curve progress', esc(p.progress != null ? F.pctU(p.progress * (p.progress <= 1 ? 100 : 1)) : '—') + ' <span class="dim">' + esc(p.raisedQuote != null ? p.raisedQuote + ' / ' + p.thresholdQuote + ' ' + (q.symbol || '') : '') + '</span>') : '') +
      row('Launched', p.launchedBlock ? '<a class="lnk" href="' + esc(SX.explorer('block', p.launchedBlock)) + '" target="_blank" rel="noopener">block ' + esc(F.int(p.launchedBlock)) + '</a>' : esc(F.date(p.createdAt))) +
      (p.pool ? row('Pool', SX.addr(p.pool)) : p.poolId ? row('Pool id', '<span title="' + esc(p.poolId) + '">' + esc(F.short(p.poolId, 6)) + '</span>') : '') +
      (soc ? row('Socials', soc) : '') +
      '</dl><p class="src mt16">Verbatim from <a href="' + esc(p.source || '#') + '" target="_blank" rel="noopener">Pons launch API</a>, read live. SPYNX never types these values.</p></div></div>';
  }
  function exposure(r) {
    const m = r.metrics || {};
    const unread = r.holders && r.holders.length && r.holders.every((h) => h.status == null);
    const pct = unread ? null : m.exposedPct;
    const ring = (v) => '<svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.9" fill="none" stroke="#1A1F2B" stroke-width="3"/><circle cx="18" cy="18" r="15.9" fill="none" stroke="url(#rg)" stroke-width="3" stroke-linecap="round" pathLength="100" stroke-dasharray="' + Math.max(0, Math.min(100, v || 0)).toFixed(1) + ' 100"/><defs><linearGradient id="rg"><stop offset="0" stop-color="#FF4D6A"/><stop offset="1" stop-color="#8F7CFF"/></linearGradient></defs></svg>';
    return '<div class="pnl"><div class="pnl__hd"><h3>Quantum exposure of supply</h3></div><div class="pnl__bd">' + (pct == null
      ? SX.empty(unread ? 'Exposure not read' : 'Holders not read', unread ? 'The key status of the holders could not be read right now, so exposure is unknown (not zero). Refresh in a minute.' : 'The holder list did not load, so exposure is unknown (not zero). Try again in a minute.', 'clock')
      : '<div class="ring"><div class="ring__c">' + ring(pct) + '<div><div><div class="ring__v down">' + esc(Math.round(pct)) + '%</div><small>of supply</small></div></div></div>' +
        '<dl class="kv"><div><dt>Held by exposed keys</dt><dd class="down">' + esc(F.pctU(pct)) + '</dd></div><div><dt>Of the listed holders</dt><dd>' + esc(F.pctU(m.exposedPctOfListed)) + '</dd></div><div><dt>Top 10 holders</dt><dd>' + esc(F.pctU(m.top10Pct)) + '</dd></div><div><dt>Top 10 without pools</dt><dd>' + esc(F.pctU(m.top10PctExPools)) + '</dd></div><div><dt>Deployer</dt><dd>' + esc(F.pctU(m.deployerPct)) + '</dd></div><div><dt>Supply in listed rows</dt><dd>' + esc(F.pctU(m.listedPct)) + '</dd></div></dl></div>') +
      '<p class="src mt16">Exposed = the wallet has signed at least one transaction, so its public key is on-chain. Pools, the curve and burn addresses are contracts, not keys.</p></div></div>';
  }
  function flags(r) {
    const f = r.flags || [];
    return '<div class="pnl"><div class="pnl__hd"><h3>Flags</h3><span class="sp"></span><span class="pnl__meta">' + f.length + '</span></div><div class="pnl__bd">' + (f.length ? '<div class="flags">' + f.map((x) => '<div class="flag flag--' + esc(x.level || 'info') + '">' + SX.icon(x.level === 'info' ? 'doc' : 'alert') + '<span>' + esc(x.text) + '</span></div>').join('') + '</div>' : '<div class="check is-ok"><i>✓</i><span>No flags raised by the live read.</span></div>') + '</div></div>';
  }
  function holders(r) {
    const h = r.holders;
    const body = !h ? '<div class="pnl__bd">' + SX.empty('Holders not read right now', 'The holder list or its on-chain re-read did not come back. Refresh in a minute.', 'clock') + '</div>'
      : '<div class="tbl-wrap"><table class="tbl hold"><thead><tr><th>#</th><th>Holder</th><th>Labels</th><th>Key</th><th class="r">Balance</th><th class="r">% supply</th></tr></thead><tbody>' + h.map((x) =>
        '<tr class="is-click" data-href="/scan/' + esc(x.address) + '"><td class="dim">' + esc(x.rank) + '</td><td>' + SX.addr(x.address) + (x.name ? ' <span class="dim">' + esc(x.name) + '</span>' : '') + '</td><td><span class="lbls">' + [...new Set(x.labels || [])].map((l) => '<span class="chip ' + (l === 'pool' || l === 'pons-curve' ? 'chip--cy' : l === 'deployer' || l === 'fee-recipient' ? 'chip--next' : 'chip--mute') + '">' + esc(l) + '</span>').join('') + '</span></td><td>' + A.status(x.status) + '</td><td class="r">' + esc(F.tok(Number(x.balance))) + '</td><td class="r">' + esc(F.pctU(x.pct, 2)) + '<span class="bar"><i style="width:' + Math.min(100, (x.pct || 0) * 2).toFixed(1) + '%"></i></span></td></tr>').join('') + '</tbody></table></div>';
    return '<div class="pnl"><div class="pnl__hd"><h3>Top holders · exposure leaderboard</h3><span class="sp"></span><span class="pnl__meta">' + esc(r.holdersSource === 'caller-list, balances re-read on-chain' ? 'top ' + ((r.holders || []).length) + ' · balances re-read on-chain' + ((r.holdersUnread || []).length ? ' · ' + r.holdersUnread.length + ' unread' : '') : r.holdersSource || '—') + '</span></div>' + body + '</div>';
  }

  /* ───────── candles (SVG) ───────── */
  function candles(box, list) {
    const L = (list || []).slice().reverse(); // GT: newest first
    if (L.length < 3) { box.innerHTML = SX.empty('No candles yet', 'GeckoTerminal has not indexed enough trades for this pool.', 'chart'); return; }
    const W = 1000, H = 270, VH = 46, top = 40, ph = H - VH - top - 6;
    const hi = Math.max(...L.map((c) => c[2])), lo = Math.min(...L.map((c) => c[3])), rg = hi - lo || hi || 1;
    const vmax = Math.max(...L.map((c) => c[5])) || 1;
    const cw = W / L.length, bw = Math.max(1.5, cw * 0.62);
    const y = (v) => top + (hi - v) / rg * ph;
    let g = '';
    for (let i = 0; i < 5; i++) { const yy = top + ph * i / 4; g += '<line x1="0" x2="' + W + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="#141823" vector-effect="non-scaling-stroke"/>'; }
    L.forEach((c, i) => {
      const x = i * cw + cw / 2, up = c[4] >= c[1], col = up ? '#22D39A' : '#FF4D6A';
      g += '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + y(c[2]).toFixed(1) + '" y2="' + y(c[3]).toFixed(1) + '" stroke="' + col + '" vector-effect="non-scaling-stroke"/>';
      const y1 = y(Math.max(c[1], c[4])), y2 = y(Math.min(c[1], c[4]));
      g += '<rect x="' + (x - bw / 2).toFixed(1) + '" y="' + y1.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, y2 - y1).toFixed(1) + '" fill="' + col + '" opacity="' + (up ? .9 : .85) + '"/>';
      const vh = c[5] / vmax * (VH - 6);
      g += '<rect x="' + (x - bw / 2).toFixed(1) + '" y="' + (H - vh).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + vh.toFixed(1) + '" fill="' + (up ? '#22D39A' : '#FF4D6A') + '" opacity=".22"/>';
    });
    const last = L[L.length - 1];
    g += '<line x1="0" x2="' + W + '" y1="' + y(last[4]).toFixed(1) + '" y2="' + y(last[4]).toFixed(1) + '" stroke="#3EE6F0" stroke-dasharray="3 4" opacity=".6" vector-effect="non-scaling-stroke"/>';
    g += '<line data-cx x1="-10" x2="-10" y1="0" y2="' + H + '" stroke="#8F7CFF" opacity=".5" vector-effect="non-scaling-stroke"/>';
    const hud = (c) => '<b>' + esc(F.utc(c[0], false)) + '</b> · O ' + esc(F.usd(c[1])) + ' H ' + esc(F.usd(c[2])) + ' L ' + esc(F.usd(c[3])) + ' C <b>' + esc(F.usd(c[4])) + '</b> · vol ' + esc(F.usd(c[5]));
    box.innerHTML = '<div class="chart__hud" data-hud>' + hud(last) + '</div><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Price candles">' + g + '</svg>';
    const svg = $('svg', box), cx = $('[data-cx]', box), hd = $('[data-hud]', box);
    svg.addEventListener('mousemove', (e) => { const rc = svg.getBoundingClientRect(); const i = Math.max(0, Math.min(L.length - 1, Math.floor((e.clientX - rc.left) / rc.width * L.length))); const x = i * cw + cw / 2; cx.setAttribute('x1', x); cx.setAttribute('x2', x); hd.innerHTML = hud(L[i]); });
    svg.addEventListener('mouseleave', () => { cx.setAttribute('x1', -10); cx.setAttribute('x2', -10); hd.innerHTML = hud(last); });
  }

  /* ───────── tape + pressure ───────── */
  function tape(box, pbox, d, sym) {
    const T = ((d && d.data) || []).map((x) => x.attributes).filter(Boolean).slice(0, 60);
    if (!T.length) { box.innerHTML = '<div class="pnl__bd">' + SX.empty('No trades yet', 'No swaps indexed for this pool.', 'feed') + '</div>'; pbox.innerHTML = ''; return; }
    const vols = T.map((t) => Number(t.volume_in_usd) || 0).sort((a, b) => b - a);
    const cut = Math.max(250, vols[Math.max(0, Math.floor(vols.length * 0.05) - 1)] || 0);
    let buy = 0, sell = 0;
    T.forEach((t) => { const v = Number(t.volume_in_usd) || 0; if (t.kind === 'buy') buy += v; else sell += v; });
    const tot = buy + sell || 1, span = (Date.parse(T[0].block_timestamp) - Date.parse(T[T.length - 1].block_timestamp)) / 1000;
    pbox.innerHTML = '<div class="press"><div class="press__l"><span class="up">Buy ' + esc(F.usd(buy)) + ' · ' + Math.round(buy / tot * 100) + '%</span><span class="down">' + Math.round(sell / tot * 100) + '% · ' + esc(F.usd(sell)) + ' Sell</span></div><div class="press__bar"><i style="width:' + (buy / tot * 100).toFixed(1) + '%"></i><i style="width:' + (sell / tot * 100).toFixed(1) + '%"></i></div><span class="src">last ' + T.length + ' swaps · ' + esc(F.ago(Date.now() / 1000 - span)) + ' span · whale = top 5% of these and ≥ $250</span></div>';
    box.innerHTML = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Age</th><th>Side</th><th class="r">USD</th><th class="r">$' + esc(sym || '') + '</th><th class="r">Price</th><th>Trader</th></tr></thead><tbody>' + T.map((t) => {
      const v = Number(t.volume_in_usd) || 0, buyS = t.kind === 'buy', amt = buyS ? t.to_token_amount : t.from_token_amount, px = buyS ? t.price_to_in_usd : t.price_from_in_usd;
      const whale = v >= cut;
      return '<tr class="' + (buyS ? 'is-buy' : 'is-sell') + (whale ? ' is-whale' : '') + '"><td>' + esc(F.ago(Date.parse(t.block_timestamp) / 1000)) + '</td><td>' + (buyS ? 'BUY' : 'SELL') + (whale ? '<span class="whale">WHALE</span>' : '') + '</td><td class="r ink">' + esc(F.usd(v)) + '</td><td class="r">' + esc(F.tok(Number(amt))) + '</td><td class="r">' + esc(F.usd(Number(px))) + '</td><td><a class="lnk" href="/scan/' + esc(t.tx_from_address) + '">' + esc(F.short(t.tx_from_address)) + '</a> <a class="xp" href="' + esc(SX.explorer('tx', t.tx_hash)) + '" target="_blank" rel="noopener" aria-label="Open tx">' + SX.icon('ext') + '</a></td></tr>';
    }).join('') + '</tbody></table></div>';
  }

  /* ───────── the radar view (Radar pane and $SPYNX pane share it) ───────── */
  async function radar(out, ca, c, opt = {}) {
    out.innerHTML = '<div class="log" data-log></div><div data-res class="mt16">' + SX.skel(7, [60, 220, 120, 90, 90]) + '</div>';
    const say = A.log($('[data-log]', out));
    say('<span class="p">›</span> token radar ' + (opt.spynx ? '$SPYNX' : esc(F.short(ca, 6))) + ' <span class="k">· Robinhood Chain 4663</span>');
    const hl = say('<span class="p">›</span> holders · robinhoodchain.blockscout.com <span class="k">(from your browser)</span>…');
    const hd = await A.bsList('robinhood', '/tokens/' + ca + '/holders', 5000);
    if (!c.alive()) return;
    const list = hd && hd.items ? hd.items.map((x) => x.address && x.address.hash).filter(Boolean).slice(0, 50) : null;
    hl.innerHTML += list ? ' <span class="up">✓</span> ' + list.length + ' rows' : ' <span class="warn">no list</span>';
    const el = say('<span class="p">›</span> engine /api/token <span class="k">Pons read live · balances + key exposure on-chain</span>…');
    let r;
    const load = async () => SX.api('/api/token?ca=' + ca + (list && list.length ? '&holders=' + list.join(',') : ''), { ttl: opt.fresh ? 0 : 15000 });
    try {
      r = await load();
    }
    catch (e) {
      if (!c.alive()) return;
      el.innerHTML += ' <span class="down">✗</span>';
      SX.fail($('[data-res]', out), e.code === 'not_a_token' ? Object.assign(e, { message: 'No token contract at this address on Robinhood Chain. If it is a wallet, open it in Q-Scan.' }) : e, () => radar(out, ca, c, opt));
      return;
    }
    if (!c.alive()) return;
    const hUnread = (r.holdersUnread || []).length;
    el.innerHTML += r.partial ? ' <span class="warn">partial</span>' + (hUnread ? ' <span class="k">' + hUnread + ' holder balances unread</span>' : '') : ' <span class="up">✓</span>';
    say('<span class="p">›</span> ' + esc('$' + (r.symbol || '?')) + ' <span class="k">·</span> ' + esc(F.usd(r.market && r.market.mcapUsd)) + ' mcap <span class="k">·</span> exposed supply <b class="down">' + esc(F.pctU(r.metrics && r.metrics.exposedPct)) + '</b>');
    const res = $('[data-res]', out);
    res.innerHTML = head(r, opt) + A.partial(r, hUnread, 'holder balances unread') + marketRow(r) +
      (opt.spynx ? '<div class="pnl mt16"><div class="pnl__hd"><h3>Chart</h3><span class="sp"></span><span class="pnl__meta" data-pool-lbl data-gt>GeckoTerminal embed</span></div><div class="embed" data-embed>' + SX.skel(6) + '</div></div>' : '') +
      '<div class="g21 mt16"><div class="col">' +
        (opt.spynx ? '' : '<div class="pnl"><div class="pnl__hd"><h3>Price</h3><span class="pnl__meta" data-pool-lbl></span><span class="sp"></span><div class="seg chart__tf" data-tf><button type="button" data-v="minute:15" aria-pressed="true">15m</button><button type="button" data-v="hour:1" aria-pressed="false">1h</button><button type="button" data-v="hour:4" aria-pressed="false">4h</button></div></div><div class="pnl__bd"><div class="chart" data-chart>' + SX.skel(5) + '</div></div></div>') +
        '<div class="pnl"><div class="pnl__hd"><i class="ldot"></i><h3>Trades tape</h3><span class="sp"></span><span class="pnl__meta" data-tape-meta>GeckoTerminal · live</span></div><div class="pnl__bd" data-press></div><div class="tape" data-tape>' + SX.skel(6) + '</div></div>' +
        holders(r) +
      '</div><div class="col">' + pons(r) + exposure(r) + flags(r) +
        '<div class="pnl"><div class="pnl__hd"><h3>Tools</h3></div><div class="pnl__bd"><div class="row-acts"><button class="btn btn--sm" type="button" data-pick>' + SX.icon('dice') + 'Fair Pick among holders</button><a class="btn btn--sm btn--ghost" href="' + esc(r.explorer) + '" target="_blank" rel="noopener">Blockscout ' + SX.icon('ext') + '</a>' + (r.market && r.market.chart ? '<a class="btn btn--sm btn--ghost" href="' + esc(r.market.chart) + '" target="_blank" rel="noopener">GeckoTerminal ' + SX.icon('ext') + '</a>' : '') + '</div>' +
        '<p class="src mt16">Response signed by the SPYNX engine key at ' + esc(F.utc(r.ts)) + ' · sources: ' + esc(Object.entries((r.market && r.market.sources) || {}).map(([k, v]) => k + ' ' + v).join(', ') || 'pons') + '</p></div></div>' +
      '</div></div>';
    A.recent('radar', ca);
    const pr = $('[data-partial-retry]', res);
    if (pr) pr.addEventListener('click', () => radar(out, ca, c, Object.assign({}, opt, { fresh: true })));
    SX.applyLinks();
    const pk = $('[data-pick]', res);
    if (pk) pk.addEventListener('click', () => {
      const ents = (r.holders || []).filter((x) => x.status === 'EXPOSED' || x.status === 'SEALED').map((x) => x.address);
      try { sessionStorage.setItem('sx:pick', JSON.stringify({ entries: ents, from: '$' + r.symbol + ' holders (wallets only, ' + ents.length + ')' })); } catch (e) {}
      A.go('seed');
    });
    // market data from GeckoTerminal for the pool
    const pool = await poolOf(ca, r);
    if (!c.alive()) return;
    const tbox = $('[data-tape]', res), pbox = $('[data-press]', res), cbox = $('[data-chart]', res);
    if (!pool) {
      tbox.innerHTML = '<div class="pnl__bd">' + SX.empty('No pool yet', r.pons && r.pons.stage === 'curve' ? 'The token still trades on its Pons bonding curve; swaps show up here once it has a pool.' : 'No pool found for this token.', 'chart') + '</div>';
      if (cbox) cbox.innerHTML = SX.empty('No chart yet', 'Candles appear once the token trades in a pool.', 'chart');
      const em = $('[data-embed]', res); if (em) em.innerHTML = SX.empty('Chart appears once the pool exists', '', 'chart');
      return;
    }
    // chart, tape and buy/sell pressure are ONE pool's (the main pool's): say which
    const mpl = r.market && r.market.mainPool && r.market.pair === pool ? 'main pool (' + (r.market.mainPool.name || SX.poolName(r.market.mainPool)) + ')' : 'main pool (…' + pool.slice(-4) + ')';
    res.querySelectorAll('[data-pool-lbl]').forEach((x) => { x.textContent = (x.hasAttribute('data-gt') ? 'GeckoTerminal · ' : '') + mpl; });
    const em = $('[data-embed]', res);
    if (em) em.innerHTML = '<iframe title="$SPYNX chart" src="https://www.geckoterminal.com/robinhood/pools/' + esc(pool) + '?embed=1&info=0&swaps=0&grayscale=0&light_chart=0" loading="lazy" allow="clipboard-write" referrerpolicy="no-referrer"></iframe>';
    let tf = 'minute:15';
    const drawC = async () => {
      if (!cbox) return;
      const [u, ag] = tf.split(':');
      try { const d = await gt('/pools/' + pool + '/ohlcv/' + u + '?aggregate=' + ag + '&limit=96&currency=usd', 30000); if (c.alive()) candles(cbox, d && d.data && d.data.attributes && d.data.attributes.ohlcv_list); }
      catch (e) { if (c.alive()) SX.fail(cbox, e, drawC); }
    };
    const drawT = async () => {
      try { const d = await gt('/pools/' + pool + '/trades', 15000); if (c.alive()) { tape(tbox, pbox, d, r.symbol); $('[data-tape-meta]', res).textContent = 'GeckoTerminal · ' + mpl + ' · ' + F.utc(Date.now() / 1000); } }
      catch (e) { if (c.alive()) SX.fail(tbox, e, drawT); }
    };
    const tfb = $('[data-tf]', res);
    if (tfb) tfb.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (!b) return; tf = b.dataset.v; $$('button', tfb).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); drawC(); });
    drawC(); drawT();
    c.every(20000, drawT); c.every(60000, drawC);
  }
  A.radar = radar;

  /* ───────── Radar pane ───────── */
  A.panes.radar = (el, arg, c) => {
    const rec = A.recent('radar');
    el.innerHTML = '<form class="qbig" data-q><input class="inp" name="a" value="' + esc(SX.isAddr(arg) ? arg : '') + '" placeholder="Paste a token CA or a Pons link" spellcheck="false" autocomplete="off" aria-label="Token contract address"><button class="btn btn--pri" type="submit">' + SX.icon('radar') + 'Radar</button></form>' +
      '<div class="qrec">' + rec.map((x) => '<button type="button" data-a="' + esc(x) + '">' + esc(F.short(x)) + '</button>').join('') + '</div><div data-out></div>';
    const f = $('[data-q]', el), out = $('[data-out]', el);
    c.dom(f, 'submit', (e) => { e.preventDefault(); const i = f.elements.a; const a = SX.extractAddr(i.value); if (!a) { i.classList.add('is-bad'); i.focus(); setTimeout(() => i.classList.remove('is-bad'), 1500); return; } A.go('radar', a.toLowerCase()); });
    c.dom($('.qrec', el), 'click', (e) => { const b = e.target.closest('[data-a]'); if (b) A.go('radar', b.dataset.a); });
    if (arg && !SX.isAddr(arg)) { out.innerHTML = SX.empty('That is not a contract address', 'A CA is 0x followed by 40 hex characters.', 'alert'); return; }
    if (!arg) {
      out.innerHTML = '<div class="pnl"><div class="pnl__hd"><i class="ldot"></i><h3>Top volume on Pons</h3><span class="sp"></span><span class="pnl__meta">pick one</span></div><div class="pnl__bd pnl__bd--flush" data-top>' + SX.skel(6) + '</div></div>';
      const top = $('[data-top]', out);
      const pull = async () => {
        try {
          const d = await SX.api('/api/feed?sort=volume&limit=12', { ttl: 20000 });
          top.innerHTML = '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Token</th><th>Stage</th><th class="r">Mcap</th><th class="r">Vol 24h</th><th class="r">Tax</th><th></th></tr></thead><tbody>' + (d.items || []).map((x) => '<tr class="is-click" data-href="/radar/' + esc(x.ca) + '"><td class="t-l"><div class="tok">' + SX.art(x.artwork, x.symbol) + '<div><b>' + esc(x.name) + '</b><span>$' + esc(x.symbol) + '</span></div></div></td><td><span class="chip ' + (x.stage === 'graduated' ? 'chip--up' : 'chip--cy') + '">' + esc(x.stage) + '</span></td><td class="r">' + esc(F.usd(x.mcapUsd)) + '</td><td class="r ink"' + (x.volSource ? ' title="' + esc(x.volSource) + '"' : '') + '>' + esc(F.usd(x.volUsd)) + (x.volScope === 'main pool' ? ' <small class="dim">main pool</small>' : '') + '</td><td class="r">' + esc(F.bps(x.taxBps || 0)) + '</td><td class="r"><a class="go" href="/radar/' + esc(x.ca) + '">' + SX.icon('radar') + 'Radar</a></td></tr>').join('') + '</tbody></table></div>';
        } catch (e) { SX.fail(top, e, pull); }
      };
      c.every(30000, pull, true);
      return;
    }
    A.headR('<button class="btn btn--sm" type="button" data-re>' + SX.icon('refresh') + 'Refresh</button>');
    c.dom($('[data-re]'), 'click', () => { A.cur = null; A.fromPath(); });
    C.isContract('robinhood', arg).then((isC) => { if (isC === false && c.alive()) { const n = document.createElement('div'); n.className = 'flag flag--info'; n.style.marginBottom = '14px'; n.innerHTML = SX.icon('scan') + '<span>This address is a wallet, not a token. <a class="lnk" href="/scan/' + esc(arg) + '">Open it in Q-Scan →</a></span>'; out.before(n); } }).catch(() => {});
    radar(out, arg.toLowerCase(), c);
  };

  /* ───────── $SPYNX pane ───────── */
  A.panes.token = (el, arg, c) => {
    const paint = () => {
      const ca = SX.ca();
      if (el._ca === ca && el.firstChild) return;
      el._ca = ca;
      if (!ca) {
        el.innerHTML = '<div class="pnl pnl--br pre"><div><span class="eyebrow"><b>$SPYNX</b> on Pons</span><h2 style="margin-top:14px">The $SPYNX panel <span class="qtext">activates at launch</span>.</h2>' +
          '<p class="hint" style="margin-top:12px;font-size:14px;max-width:520px">It switches on by itself the moment the contract address is published at the top of the home page. Nothing to refresh.</p>' +
          '<div class="pre__list">' + [['chart', 'Live chart (GeckoTerminal embed)'], ['feed', 'Trades tape with whale highlight'], ['chart', 'Buy / sell pressure'], ['shield', 'Holders + exposure leaderboard: which top wallets have published keys'], ['radar', 'Pons settings, read live, never typed']].map((x) => '<div>' + SX.icon(x[0]) + x[1] + '</div>').join('') + '</div>' +
          '<div class="row-acts mt24"><a class="btn btn--q" href="/token">How to buy on Pons</a><a class="btn btn--ghost" href="/app#feed">Watch the launch feed</a></div></div>' +
          '<picture><source srcset="/assets/img/spynx-full-640.avif?v=ee54a7b80f" type="image/avif"><source srcset="/assets/img/spynx-full-640.webp?v=8e35e8493b" type="image/webp"><img class="pre__img" src="/assets/img/spynx-full-640.jpg?v=87efc4b70c" alt="SPYNX, the robot Sphynx cat" width="300" height="300" loading="lazy"></picture></div>';
        return;
      }
      el.innerHTML = '';
      const out = document.createElement('div'); el.appendChild(out);
      radar(out, ca.toLowerCase(), c, { spynx: true });
    };
    paint();
    c.on('config', paint);
  };
})();
