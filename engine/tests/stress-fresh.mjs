// usage: node tests/stress-fresh.mjs https://<branch>.spynx.pages.dev   (6 tokens × 50–60 fresh holders, tokens=60)
// harder: 5 different Pons tokens × 50 of their own recent receivers (fresh exposure reads each time), plus holders=60 and tokens=60
const BASE = process.argv[2] || 'https://engine-check.spynx.pages.dev';
const DB = 'https://robinhood.daybreak-rpc.network', TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const rpc = async (method, params) => { const j = await (await fetch(DB, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json(); if (j.error) throw new Error(j.error.message); return j.result; };
const head = Number(await rpc('eth_blockNumber', []));
const feed = await (await fetch(BASE + '/api/feed?sort=volume&limit=40')).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function receivers(ca, want) {
  const s = new Set();
  for (let k = 0; k < 160 && s.size < want; k += 8) {
    const res = await Promise.all(Array.from({ length: 8 }, (_, d) => { const b = head - (k + d + 1) * 2000; return rpc('eth_getLogs', [{ address: ca, fromBlock: '0x' + b.toString(16), toBlock: '0x' + (b + 1999).toString(16), topics: [TOPIC] }]).catch(() => []); }));
    for (const logs of res) for (const l of logs) for (const t of [l.topics[1], l.topics[2]]) if (t) { const a = '0x' + t.slice(26); if (!/^0x0{40}$/.test(a)) s.add(a); }
  }
  return [...s];
}
const picks = [];
for (const it of feed.items) { if (picks.length >= 6) break; const r = await receivers(it.ca, 60); if (r.length >= 50) picks.push([it.ca, it.symbol, r]); }
console.log('tokens with ≥50 recent addresses:', picks.map((p) => p[1] + ':' + p[2].length).join(' '));
let good = 0, n = 0;
for (const [i, [ca, sym, addrs]] of picks.entries()) {
  const list = addrs.slice(0, i === 5 ? 60 : 50); n++;
  const t0 = Date.now(), r = await fetch(BASE + '/api/token?ca=' + ca + '&holders=' + list.join(','));
  const j = await r.json().catch(() => ({}));
  const okv = r.status === 200 && Array.isArray(j.holders) && j.holders.length > 0 && j.holdersUnread.length === 0 && !j.partial && j.holders.every((h) => h.status);
  good += okv;
  console.log('holders=' + list.length, sym, okv ? 'OK ' : 'BAD', r.status, 'rows', j.holders && j.holders.length, 'exposed%', j.metrics && j.metrics.exposedPct, 'sub', j.subrequests, (Date.now() - t0) + 'ms', JSON.stringify(j.timing || {}), (j.errors || []).join(' | ').slice(0, 160), j.error ? JSON.stringify(j.error) : '');
  await sleep(1200);
}
// tokens=60 for a busy holder (the address that appears most across the picked tokens)
const cnt = {}; for (const p of picks) for (const a of p[2]) cnt[a] = (cnt[a] || 0) + 1;
const who = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
const t60 = feed.items.map((x) => x.ca).concat(picks.map((p) => p[0])).filter((v, i, a) => a.indexOf(v) === i).slice(0, 40);
const extra = (await (await fetch(BASE + '/api/feed?sort=new&limit=40')).json()).items.map((x) => x.ca);
const toks = [...new Set([...t60, ...extra])].slice(0, 60);
const t0 = Date.now(), r = await fetch(BASE + '/api/scan?address=' + who + '&tokens=' + toks.join(','));
const j = await r.json(); const tk = j.tokens || {}; n++;
const okv = r.status === 200 && tk.unread && tk.unread.length === 0 && tk.complete; good += okv;
console.log('tokens=' + toks.length, who.slice(0, 10), okv ? 'OK ' : 'BAD', r.status, 'held', tk.count, 'unread', tk.unread && tk.unread.length, 'sub', j.subrequests, (Date.now() - t0) + 'ms', (j.errors || []).join(' | ').slice(0, 160));
console.log('RESULT', good + '/' + n);
