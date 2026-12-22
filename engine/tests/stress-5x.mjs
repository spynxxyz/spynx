// usage: node tests/stress-5x.mjs https://<branch>.spynx.pages.dev   (5× holders=50 + 5× tokens=25, real data)
// 5× holders=50 and 5× tokens=25 against a deployed engine (real data). Usage: node stress.mjs <base url>
const BASE = process.argv[2] || 'https://engine-check.spynx.pages.dev';
const BUN = '0x07ebb29a38fbcb41563817e5e19f2cec619c90d2', BUSY = '0x15d24b87794b22c283138149560136fce2e0aca1', DEPLOYER = '0xb9f5f4ea1af1f5d3678470eb98e8fbdcadeb24b0';
const DB = 'https://robinhood.daybreak-rpc.network';
const rpc = async (method, params) => { const j = await (await fetch(DB, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json(); if (j.error) throw new Error(j.error.message); return j.result; };
const head = Number(await rpc('eth_blockNumber', []));
const recv = new Set();
for (let k = 0; k < 120 && recv.size < 60; k += 4) {
  const res = await Promise.all([0, 1, 2, 3].map((d) => { const b = head - (k + d + 1) * 2000; return rpc('eth_getLogs', [{ address: BUN, fromBlock: '0x' + b.toString(16), toBlock: '0x' + (b + 1999).toString(16), topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'] }]).catch(() => []); }));
  for (const logs of res) for (const l of logs) for (const t of [l.topics[1], l.topics[2]]) { const a = '0x' + t.slice(26); if (!/^0x0{40}$/.test(a)) recv.add(a); }
}
const holders = [...recv].slice(0, 50);
const feed = await (await fetch(BASE + '/api/feed?sort=volume&limit=40')).json();
const tokens = feed.items.map((x) => x.ca).slice(0, 25);
console.log('real BUN addresses:', holders.length, '· Pons tokens:', tokens.length);
const rot = (a, k) => a.slice(k).concat(a.slice(0, k));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let okH = 0, okT = 0;
for (let i = 0; i < 5; i++) {
  const t0 = Date.now();
  const r = await fetch(BASE + '/api/token?ca=' + BUN + '&holders=' + rot(holders, i * 7).join(','));
  const j = await r.json().catch(() => ({}));
  const good = r.status === 200 && Array.isArray(j.holders) && j.holders.length > 0 && j.holdersUnread && j.holdersUnread.length === 0 && !j.partial;
  okH += good;
  console.log('holders=50 #' + (i + 1), good ? 'OK ' : 'BAD', r.status, 'rows', j.holders && j.holders.length, 'unread', j.holdersUnread && j.holdersUnread.length, 'partial', j.partial, 'sub', j.subrequests, (Date.now() - t0) + 'ms', 'cache', r.headers.get('x-spynx-cache') || '-', JSON.stringify(j.timing || {}), (j.errors || []).join(' | ').slice(0, 200), j.error ? JSON.stringify(j.error).slice(0, 200) : '');
  await sleep(1500);
}
for (let i = 0; i < 5; i++) {
  const t0 = Date.now(), who = i % 2 ? DEPLOYER : BUSY;
  const r = await fetch(BASE + '/api/scan?address=' + who + '&tokens=' + rot(tokens, i * 5).join(','));
  const j = await r.json().catch(() => ({}));
  const tk = j.tokens || {};
  const good = r.status === 200 && tk.unread && tk.unread.length === 0 && tk.complete === true && !(j.errors || []).some((e) => /token/i.test(e));
  okT += good;
  console.log('tokens=25 #' + (i + 1), good ? 'OK ' : 'BAD', r.status, who.slice(0, 8), 'held', tk.count, 'unread', tk.unread && tk.unread.length, 'partial', j.partial, 'sub', j.subrequests, (Date.now() - t0) + 'ms', 'cache', r.headers.get('x-spynx-cache') || '-', JSON.stringify(j.timing || {}), (j.errors || []).join(' | ').slice(0, 200), j.error ? JSON.stringify(j.error).slice(0, 200) : '');
  await sleep(1500);
}
console.log('RESULT holders=50', okH + '/5', '· tokens=25', okT + '/5');
