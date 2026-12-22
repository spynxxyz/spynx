/* SPYNX engine · base: constants, errors, signed JSON responses (receipts), rate limits, caches, budgeted fetch, D1 helpers.
   Contract: ../API.md. Every src/*.js file shares one scope (build.py joins them after kit/noble.js, kit/pq.js, kit/recover.js). */

const ENGINE_VERSION = '1.0.0';
const ISSUER = 'spynx.xyz';
const SITE_URL = 'https://spynx.xyz';
const ROBINHOOD = 4663;
const UA = 'spynx-engine/1.0 (+https://spynx.xyz)';
const SUBREQ_MAX = 46;          // Workers Free: 50 subrequests per invocation; keep a margin for D1 and retries

const nowS = () => Math.floor(Date.now() / 1000);
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const lowAddr = (a) => (typeof a === 'string' && ADDR.test(a.trim()) ? a.trim().toLowerCase() : null);
const jp = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (e) { return d; } };
const clampInt = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const iso = (t) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

class E extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra || {}; }
}

// ---------------- crypto helpers (QHNoble from kit/noble.js, SpynxRecover from kit/recover.js) ----------------
const enc = new TextEncoder();
const NB = globalThis.QHNoble;
const hexOf = (b) => '0x' + NB.bytesToHex(b);
const keccakHex = (bytesOrString) => hexOf(NB.keccak_256(typeof bytesOrString === 'string' ? enc.encode(bytesOrString) : bytesOrString));
const randHex = (n) => NB.bytesToHex(crypto.getRandomValues(new Uint8Array(n)));
async function sha256hex(s) { return NB.bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))); }
// the base-point table is built once per isolate at start-up (global scope), not inside a request's CPU budget
try { NB.secp256k1.utils.precompute(8); } catch (e) {}

// EIP-55 checksum; a mixed-case address with a wrong checksum is refused (a typo guard)
function checkAddress(raw, what = 'address') {
  const a = String(raw == null ? '' : raw).trim();
  if (!ADDR.test(a)) throw new E(400, 'bad_address', 'The ' + what + ' must be 0x followed by 40 hex characters.');
  const low = a.toLowerCase(), body = a.slice(2);
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && a.slice(0, 2) + body !== SpynxRecover.checksum(low)) throw new E(400, 'bad_checksum', 'The ' + what + ' has mixed case but its EIP-55 checksum is wrong. Check for a typo.');
  return low;
}

// ---------------- receipts: EIP-191 personal_sign by the engine signer (env SIGNER_KEY) ----------------
let SIGNER = null;
function signerOf(env) {
  const k = String(env.SIGNER_KEY || '').trim().replace(/^0x/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(k)) return null;
  if (SIGNER && SIGNER.k === k) return SIGNER;
  const pub = NB.secp256k1.getPublicKey(k, false);
  SIGNER = { k, address: hexOf(NB.keccak_256(pub.slice(1)).slice(-20)) };
  return SIGNER;
}
function personalSign(k, message) {
  const sig = NB.secp256k1.sign(SpynxRecover.personalHash(message), k);
  return '0x' + sig.toCompactHex() + (27 + sig.recovery).toString(16);
}
// canonical JSON (keys sorted A–Z at every level, no spaces): one definition, shared with the browser (kit/verify.js)
const canonical = (v) => SpynxVerify.canonical(v);
function signStatement(env, obj) {
  const s = signerOf(env);
  if (!s) return null;
  const message = canonical(obj);
  return { signer: s.address, message, signature: personalSign(s.k, message) };
}
// The response receipt signs keccak256 of the exact body bytes WITHOUT the receipt. The receipt is appended as the last key.
function receiptFor(env, path, bodyText) {
  return signStatement(env, { at: nowS(), body: keccakHex(bodyText), issuer: ISSUER, path, v: 1 });
}

// ---------------- responses ----------------
const CORS = {
  'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-session-id, mcp-protocol-version, last-event-id',
  'access-control-expose-headers': 'retry-after, mcp-session-id, x-spynx-signer', 'access-control-max-age': '86400',
};
const BASE_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000; includeSubDomains', ...CORS };
// cx = per-request context { env, ctx, req, url, path, ip, sub }
function J(cx, obj, status = 200, headers = {}) {
  const body = JSON.stringify(obj);
  const rc = receiptFor(cx.env, cx.path, body);
  const text = rc ? body.slice(0, -1) + (body === '{}' ? '' : ',') + '"receipt":' + JSON.stringify(rc) + '}' : body;
  const h = { ...BASE_HEADERS, 'cache-control': 'no-store', ...headers };
  if (rc) h['x-spynx-signer'] = rc.signer;
  if (/\.pages\.dev$/.test(cx.url.hostname)) h['x-robots-tag'] = 'noindex';
  return new Response(text, { status, headers: h });
}
function errorResponse(cx, e) {
  if (e instanceof E) {
    const h = e.extra.retryAfter ? { 'retry-after': String(e.extra.retryAfter) } : {};
    const extra = { ...e.extra }; delete extra.retryAfter;
    return J(cx, { error: { message: e.message, code: e.code, ...(e.extra.retryAfter ? { retryAfter: e.extra.retryAfter } : {}), ...extra } }, e.status, h);
  }
  const msg = String((e && e.message) || e);
  console.log('server_error', cx.path, msg.slice(0, 300));
  if (/D1_ERROR|daily (row|read|write)|exceeded/i.test(msg)) return J(cx, { error: { message: 'Storage is busy. Try again in a minute.', code: 'unavailable' } }, 503);
  // upstream trouble that escaped a handler (aborted/timed-out fetch, lost connection, subrequest budget): 502, worth a retry
  if (/abort|timed? ?out|network|connection|fetch failed|subrequest|internal error/i.test(msg) || (e && (e.name === 'AbortError' || e.budget)))
    return J(cx, { error: { message: 'A data source did not answer. Try again in a few seconds.', code: 'upstream', retryable: true } }, 502);
  return J(cx, { error: { message: 'Something broke on our side. Try again.', code: 'server_error' } }, 500);
}
const cacheHdr = (sec) => ({ 'cache-control': 'public, max-age=' + sec });

async function readJson(request, max = 64000) {
  const t = await request.text();
  if (t.length > max) throw new E(413, 'too_long', 'The request body is too large.');
  if (!t.trim()) return {};
  try { const v = JSON.parse(t); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch (e) {}
  throw new E(400, 'bad_request', 'The body is not a JSON object.');
}

// ---------------- rate limits (per isolate, in memory, keyed by IP) ----------------
const buckets = new Map();
function limit(cx, name, n, ms) {
  const key = name + '|' + cx.ip, now = Date.now();
  let b = buckets.get(key);
  if (!b || now > b.reset) { b = { n: 0, reset: now + ms }; buckets.set(key, b); }
  if (++b.n > n) throw new E(429, 'rate_limited', 'Too many requests. Wait a moment and try again.', { retryAfter: Math.max(1, Math.ceil((b.reset - now) / 1000)) });
  if (buckets.size > 5000) for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k);
}
const clientIp = (request) => request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'local';

// ---------------- per-isolate memo (hot reads) ----------------
const memo = new Map();
const inflight = new Map();
async function cached(key, ms, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() < hit.exp) return hit.v;
  if (inflight.has(key)) return inflight.get(key);
  // partial answers are kept only 3 s (enough to join concurrent callers), so the next request tries again
  const p = (async () => { try { const v = await fn(); memo.set(key, { v, exp: Date.now() + (v && v.partial ? Math.min(ms, 3000) : ms) }); return v; } finally { inflight.delete(key); } })();
  inflight.set(key, p);
  if (memo.size > 3000) for (const [k, v] of memo) if (Date.now() > v.exp) memo.delete(k);
  return p;
}
const stale = (key) => { const h = memo.get(key); return h ? h.v : undefined; };

// ---------------- budgeted fetch (subrequests are counted per invocation) ----------------
async function xfetch(cx, url, opts = {}, ms = 12000) {
  if (cx.sub >= SUBREQ_MAX) { const e = new Error('subrequest budget used up'); e.budget = true; throw e; }
  cx.sub++;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  const headers = { 'user-agent': UA, accept: 'application/json', ...(opts.headers || {}) };
  try { return await fetch(url, { ...opts, headers, signal: ctl.signal }); }
  finally { clearTimeout(timer); }
}
async function fetchJson(cx, url, opts = {}, ms = 12000) {
  const r = await xfetch(cx, url, opts, ms);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  return { status: r.status, ok: r.ok, json, text, ct: r.headers.get('content-type') || '', retryAfter: r.headers.get('retry-after') };
}
const budgetLeft = (cx) => SUBREQ_MAX - cx.sub;

// ---------------- D1 helpers ----------------
async function metaGet(env, k) { return env.DB.prepare('SELECT v, t FROM meta WHERE k = ?').bind(k).first(); }
async function metaSet(env, k, v, t = nowS()) {
  await env.DB.prepare('INSERT INTO meta (k, v, t) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, t = excluded.t').bind(k, v, t).run();
}
async function bump(env, k, by = 1) {
  await env.DB.prepare('INSERT INTO counters (k, n, t) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET n = n + excluded.n, t = excluded.t').bind(k, by, nowS()).run();
}
