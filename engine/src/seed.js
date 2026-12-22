/* SPYNX engine · Q-Seed: hourly quantum randomness pulse, chained and signed. Fair Pick. */

const QRNG_URL = 'https://lfdr.de/qrng_api/qrng?length=32&format=HEX';
// operator as named on its own page (https://lfdr.de/QRNG/, read 22 Dec 2026): "Laboratory for Digitalisation" (OTH Regensburg),
// "backed by a ID Quantique QRNG PCIe" (Quantis PCI chip)
const QRNG_SOURCE = 'Laboratory for Digitalisation (LfD), OTH Regensburg · ID Quantique Quantis QRNG PCIe · https://lfdr.de/QRNG/';
const SEED_RETRY_SEC = 120;   // a failed QRNG read is retried at most every 2 minutes within the same hour
const hourOf = (t = nowS()) => Math.floor(t / 3600) * 3600;

function pulseView(r) {
  if (!r) return null;
  const p = { n: r.n, hour: iso(r.hour), hourTs: r.hour, qrngHex: r.qrng, qrngSource: r.source, block: r.block, blockHash: r.block_hash, prevSeed: r.prev_seed, seed: r.seed, signer: r.signer, sig: r.sig, createdAt: r.created };
  p.message = SpynxVerify.canonical(SpynxVerify.pulseStatement(p));
  return p;
}
const lastPulse = (env) => env.DB.prepare('SELECT * FROM pulses ORDER BY n DESC LIMIT 1').first();

// make the pulse for the current UTC hour if it does not exist yet (lazy: the first request of the hour does it)
let pulseHourDone = 0;
async function ensurePulse(cx) {
  const env = cx.env, hour = hourOf(), now = nowS();
  if (pulseHourDone === hour) return { state: 'exists' };
  const last = await lastPulse(env);
  if (last && last.hour >= hour) { pulseHourDone = hour; return { state: 'exists' }; }
  const miss = await env.DB.prepare('SELECT tries, t FROM seed_misses WHERE hour = ?').bind(hour).first();
  if (miss && now - miss.t < SEED_RETRY_SEC) return { state: 'qrng-down', retryAt: miss.t + SEED_RETRY_SEC };
  // one maker at a time (30 s lock in D1)
  await env.DB.prepare("INSERT INTO meta (k, v, t) VALUES ('seedlock', '', 0) ON CONFLICT(k) DO NOTHING").run();
  const lock = await env.DB.prepare("UPDATE meta SET t = ? WHERE k = 'seedlock' AND t < ?").bind(now, now - 30).run();
  if (!lock.meta || !lock.meta.changes) return { state: 'busy' };
  let qrng = null, err = null;
  try {
    const r = await fetchJson(cx, QRNG_URL, {}, 8000);
    const q = r.json && typeof r.json.qrn === 'string' ? r.json.qrn.trim().toLowerCase() : '';
    if (r.ok && /^[0-9a-f]{64}$/.test(q) && Number(r.json.length) === 32) qrng = '0x' + q;
    else err = 'QRNG answered ' + r.status + (r.json && r.json.error ? ': ' + String(r.json.error).slice(0, 80) : ' without 32 bytes');
  } catch (e) { err = 'QRNG unreachable: ' + String(e.message || e).slice(0, 80); }
  if (!qrng) {
    await env.DB.prepare('INSERT INTO seed_misses (hour, tries, error, t) VALUES (?, 1, ?, ?) ON CONFLICT(hour) DO UPDATE SET tries = tries + 1, error = excluded.error, t = excluded.t').bind(hour, err, now).run();
    await env.DB.prepare("UPDATE meta SET t = 0 WHERE k = 'seedlock'").run();
    return { state: 'qrng-down', error: err, retryAt: now + SEED_RETRY_SEC };
  }
  try {
    const b = await rpc(cx, ROBINHOOD, 'eth_getBlockByNumber', ['latest', false]);
    const n = last ? last.n + 1 : 0, prevSeed = last ? last.seed : SpynxVerify.ZERO32;
    const p = { n, hour: iso(hour), qrngHex: qrng, qrngSource: QRNG_SOURCE, block: num(b.number), blockHash: String(b.hash).toLowerCase(), prevSeed };
    p.seed = SpynxVerify.seedOf(p.qrngHex, p.blockHash, p.prevSeed);
    const st = signStatement(env, SpynxVerify.pulseStatement(p));
    if (!st) throw new Error('no signer key');
    const ins = await env.DB.prepare('INSERT OR IGNORE INTO pulses (n, hour, qrng, source, block, block_hash, prev_seed, seed, signer, sig, created) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COALESCE(MAX(n), -1) FROM pulses) = ?')
      .bind(n, hour, p.qrngHex, p.qrngSource, p.block, p.blockHash, p.prevSeed, p.seed, st.signer, st.signature, now, n - 1).run();
    if (ins.meta && ins.meta.changes) pulseHourDone = hour;
    return { state: ins.meta && ins.meta.changes ? 'created' : 'raced' };
  } finally {
    await env.DB.prepare("UPDATE meta SET t = 0 WHERE k = 'seedlock'").run().catch(() => {});
  }
}

async function seedMeta(env) {
  const now = nowS(), hour = hourOf(now);
  const misses = await env.DB.prepare('SELECT hour, tries, error, t FROM seed_misses ORDER BY hour DESC LIMIT 24').all();
  return { nextHourAt: hour + 3600, lazy: 'A pulse is made on the first request in each UTC hour; an hour with no requests, or with the QRNG down, has no pulse.',
    signer: signerOf(env) ? signerOf(env).address : null, qrngSource: QRNG_SOURCE, formula: 'seed = keccak256(qrng ‖ blockHash ‖ prevSeed); pulse 0 uses prevSeed = 0x00…00 (32 bytes)',
    signedMessage: 'canonical JSON of { block, blockHash, hour, issuer, kind:"q-seed", n, prevSeed, qrngHex, qrngSource, seed, v:1 }, EIP-191 personal_sign',
    missedHours: (misses.results || []).map((m) => ({ hour: iso(m.hour), tries: m.tries, error: m.error, lastTry: m.t, pulse: null })) };
}

async function apiSeedLatest(cx) {
  let made = null;
  try { made = await ensurePulse(cx); } catch (e) { made = { state: 'error', error: String(e.message || e).slice(0, 120) }; }
  const last = await lastPulse(cx.env);
  const meta = await seedMeta(cx.env);
  const hour = hourOf();
  return { pulse: pulseView(last), currentHour: iso(hour), currentHourHasPulse: !!(last && last.hour >= hour), make: made ? made.state : null, ...(made && made.error ? { makeError: made.error } : {}), ...meta, ts: nowS() };
}
async function apiSeedOne(cx, n) {
  if (!/^\d{1,9}$/.test(n)) throw new E(400, 'bad_request', 'The pulse number must be a whole number.');
  const r = await cx.env.DB.prepare('SELECT * FROM pulses WHERE n = ?').bind(Number(n)).first();
  if (!r) throw new E(404, 'not_found', 'No pulse with that number (yet).');
  const prev = r.n > 0 ? await cx.env.DB.prepare('SELECT seed FROM pulses WHERE n = ?').bind(r.n - 1).first() : null;
  return { pulse: pulseView(r), prevPulseSeed: prev ? prev.seed : r.n === 0 ? SpynxVerify.ZERO32 : null, ts: nowS() };
}
async function apiSeedRange(cx, url) {
  const sp = url.searchParams;
  if (!sp.has('from') && !sp.has('to')) return apiSeedLatest(cx);
  const last = await lastPulse(cx.env);
  const top = last ? last.n : -1;
  const to = sp.has('to') ? clampInt(sp.get('to'), 0, 1e9, top) : top;
  const from = sp.has('from') ? clampInt(sp.get('from'), 0, 1e9, 0) : Math.max(0, to - 49);
  if (to < from) throw new E(400, 'bad_request', 'to must be ≥ from.');
  if (to - from >= 200) throw new E(400, 'bad_request', 'At most 200 pulses per call.');
  const rows = await cx.env.DB.prepare('SELECT * FROM pulses WHERE n BETWEEN ? AND ? ORDER BY n ASC').bind(from, to).all();
  return { from, to, latest: top, pulses: (rows.results || []).map(pulseView), ts: nowS() };
}

// POST /api/pick { n | seed, entries: [...], count } → winners (deterministic; anyone can recompute)
async function apiPick(cx, b) {
  let seed = null, pulse = null;
  if (b.n != null) {
    const r = await cx.env.DB.prepare('SELECT * FROM pulses WHERE n = ?').bind(Number(b.n)).first();
    if (!r) throw new E(404, 'not_found', 'No pulse with that number.');
    pulse = pulseView(r); seed = r.seed;
  } else if (typeof b.seed === 'string' && HASH.test(b.seed)) seed = b.seed.toLowerCase();
  else throw new E(400, 'bad_request', 'Give n (a pulse number) or seed (0x + 64 hex).');
  let entries = b.entries;
  if (typeof entries === 'string') entries = entries.split('\n');
  if (!Array.isArray(entries)) throw new E(400, 'bad_request', 'entries must be a list (or one string with one entry per line).');
  entries = entries.map((e) => String(e == null ? '' : e).trim()).filter(Boolean);
  if (!entries.length) throw new E(400, 'bad_request', 'entries is empty.');
  if (entries.length > 10000) throw new E(400, 'bad_request', 'At most 10,000 entries.');
  if (entries.some((e) => e.length > 200)) throw new E(400, 'bad_request', 'An entry is longer than 200 characters.');
  const count = clampInt(b.count, 1, Math.min(1000, entries.length), 1);
  const winners = SpynxVerify.pick(seed, entries, count);
  return { pulse: pulse ? { n: pulse.n, hour: pulse.hour, seed: pulse.seed, sig: pulse.sig, signer: pulse.signer } : null, seed, entries: entries.length, entriesKeccak: keccakHex(entries.join('\n')),
    count, winners, formula: 'entries = trimmed non-empty lines in order; for k = 0..count-1: j = uint256(keccak256(seed ‖ uint32be(k))) mod remaining.length; winner = remaining.splice(j, 1)', ts: nowS() };
}
