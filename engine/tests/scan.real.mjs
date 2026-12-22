// Real-network scan check (local worker, in-memory DB; production counters untouched).
// usage: python3 -I build.py && NET=real node tests/scan.real.mjs [address …]
import { call } from './harness.mjs';
const addrs = process.argv.slice(2).length ? process.argv.slice(2) : ['0x48649435da487b1a79c626594d5aa2e3ba962e08', '0x15d2d3b4b2ad6e1e7ed2a8c3a1b4ce0c5e5aaca1'];
let bad = 0;
for (const a of addrs) {
  const t0 = Date.now();
  const r = await call('GET', '/api/scan?address=' + a);
  const j = r.json || {};
  if (r.status >= 500) bad++;
  console.log(a, r.status, j.status || (j.error && j.error.code), 'grade', j.grade, 'partial', j.partial, 'sub', j.subrequests, (Date.now() - t0) + 'ms', JSON.stringify(j.errors || j.error || '').slice(0, 300));
}
process.exit(bad ? 1 : 0);
