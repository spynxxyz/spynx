// Real-network Radar + feed check (local worker, in-memory DB). usage: python3 -I build.py && NET=real node tests/radar.real.mjs
import { call } from './harness.mjs';
let bad = 0;
const ok = (c, name, extra) => { if (!c) { bad++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } else console.log('ok  ', name); };
const PM = '0x8366a39cc670b4001a1121b8f6a443a643e40951', RS = '0xa147624fd91da5586ed01506ddf598888e7a4631', RL = '0xd0f7d8c6e9f6d80c297bebe4f7fd1b9c8125c32f', PL = '0x267444d099b10fb5ed7c3cc7b7c767adca574952';
// $BANKD (Pons V2, pool id only): PoolManager + liquidity locker
let r = await call('GET', '/api/token?ca=0x501835881dbb8c6d36f80d8e9920f8f38a7ad00d&holders=' + [PM, RS].join(','));
let j = r.json || {};
const rows = j.holders || [];
ok(r.status === 200 && rows.length >= 1, 'BANKD holders rows', { status: r.status, n: rows.length, err: j.errors });
ok(rows.every((x) => x.labels.includes('pool') || x.labels.includes('locker')), 'BANKD rows labelled pool/locker', rows.map((x) => [x.address.slice(0, 10), x.labels, x.name, x.pct]));
ok(!(j.flags || []).some((f) => f.code === 'concentration'), 'BANKD no false concentration flag', j.flags);
ok(j.metrics && j.metrics.top10PctExPools === 0, 'BANKD top10 ex pools = 0', j.metrics);
// $DELTA: RobinhoodLocker + PoolManager not counted as holders outside pools
r = await call('GET', '/api/token?ca=0xe8ffd7e24187f72afb08d75b1bb13088a989a791&holders=' + [RL, PM, '0xda4bcee76b29efec9697fcf663601c2042043968'].join(','));
j = r.json || {};
const by = Object.fromEntries((j.holders || []).map((x) => [x.address, x]));
ok(by[RL] && by[RL].labels.includes('locker') && by[PM] && by[PM].labels.includes('pool'), 'DELTA locker + PoolManager labelled', (j.holders || []).map((x) => [x.address.slice(0, 10), x.labels]));
ok(j.market && (j.market.vol24hUsd == null || j.market.vol24hUsd <= (j.market.mcapUsd || 1) * 50), 'DELTA market vol plausible', j.market);
// feed: 24 h volume from DexScreener, never more than 50× mcap
r = await call('GET', '/api/feed?sort=volume&limit=10');
j = r.json || {};
ok(r.status === 200 && (j.items || []).length > 0, 'feed volume answers', { status: r.status });
ok((j.items || []).every((x) => x.volUsd == null || (/^(dexscreener h24 · (\d+ pairs?|main pool \(.+\))|geckoterminal h24 · all pools)$/.test(x.volSource) && (!x.mcapUsd || x.volUsd <= x.mcapUsd * 50))), 'feed volUsd plausible + labelled', (j.items || []).map((x) => [x.symbol, x.mcapUsd, x.volUsd]));
// PONS (≈30 pairs): the token pane sums every pair, the main pool is labelled next to it
r = await call('GET', '/api/token?ca=0x39dbed3a2bd333467115de45665cc57f813c4571');
j = r.json || {};
const m = j.market || {};
ok(r.status === 200 && m.volScope === 'all pairs' && m.pairs > 5 && m.mainPool && m.vol24hUsd > m.mainPool.vol24hUsd && m.liquidityUsd > m.mainPool.liquidityUsd && m.txns24h && m.txns24h.buys > m.mainPool.txns24h.buys, 'PONS market = all pairs summed, main pool labelled', { scope: m.volScope, pairs: m.pairs, vol: m.vol24hUsd, liq: m.liquidityUsd, tx: m.txns24h, main: m.mainPool, src: m.sources });
console.log('PONS all pairs: vol ' + Math.round(m.vol24hUsd) + ' liq ' + Math.round(m.liquidityUsd) + ' txns ' + JSON.stringify(m.txns24h) + ' pairs ' + m.pairs + ' | main pool ' + (m.mainPool && m.mainPool.name) + ' vol ' + Math.round((m.mainPool || {}).vol24hUsd) + ' liq ' + Math.round((m.mainPool || {}).liquidityUsd) + ' txns ' + JSON.stringify((m.mainPool || {}).txns24h));
r = await call('GET', '/api/feed?sort=volume&limit=10');
j = r.json || {};
console.log((j.items || []).map((x) => '$' + x.symbol + ' mcap ' + Math.round(x.mcapUsd || 0) + ' vol24 ' + (x.volUsd == null ? '—' : Math.round(x.volUsd)) + ' · ' + x.volSource).join('\n'));
process.exit(bad ? 1 : 0);
