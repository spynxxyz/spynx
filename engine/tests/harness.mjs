// Runs the built engine (dist/_worker.js) in Node 22 with a D1 adapter over node:sqlite and a fake ASSETS binding.
// NET=real uses the real network (public RPCs, Pons, …); otherwise tests install a fake fetch (see local.test.mjs).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
export const sqlite = new DatabaseSync(':memory:');
const schema = readFileSync(path.join(here, '..', 'schema.sql'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
for (const st of schema.split(';').map((s) => s.trim()).filter(Boolean)) sqlite.exec(st);
const norm = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
class Stmt {
  constructor(sql, params = []) { this.sql = sql; this.params = params; }
  bind(...p) { return new Stmt(this.sql, p.map(norm)); }
  _exec(kind) {
    const s = sqlite.prepare(this.sql);
    const isRead = /^\s*(SELECT|WITH)/i.test(this.sql) || /RETURNING/i.test(this.sql);
    if (kind === 'first') { const r = s.get(...this.params); return r ? { ...r } : null; }
    if (isRead) { const rows = s.all(...this.params).map((r) => ({ ...r })); return { results: rows, success: true, meta: { changes: 0 } }; }
    const r = s.run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes) } };
  }
  async all() { return this._exec('all'); }
  async first() { return this._exec('first'); }
  async run() { return this._exec('run'); }
}
export const DB = {
  prepare: (sql) => new Stmt(sql),
  async batch(stmts) { sqlite.exec('BEGIN'); try { const out = stmts.map((s) => s._exec('all')); sqlite.exec('COMMIT'); return out; } catch (e) { sqlite.exec('ROLLBACK'); throw e; } },
};
export const realFetch = globalThis.fetch;
export const net = { calls: [], handler: null };
if (process.env.NET !== 'real') {
  globalThis.fetch = async (input, opts = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    net.calls.push(url);
    if (!net.handler) throw new Error('no fake network for ' + url);
    return net.handler(url, opts);
  };
} else {
  globalThis.fetch = async (input, opts = {}) => { net.calls.push(typeof input === 'string' ? input : input.url); return realFetch(input, opts); };
}
const dir = mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'spx-'));
const file = path.join(dir, 'worker.mjs');
writeFileSync(file, readFileSync(path.join(here, '..', 'dist', '_worker.js'), 'utf8'));
export const worker = (await import(pathToFileURL(file).href)).default;
export const N = globalThis.QHNoble;
const ASSETS = { fetch: async (req) => { const u = new URL(req.url); if (['/', '/app'].includes(u.pathname)) return new Response('page ' + u.pathname, { status: 200 }); return new Response('nf', { status: 404 }); } };
export const SIGNER_KEY = randomBytes(32).toString('hex');
export const env = { DB, ASSETS, SIGNER_KEY, SALT: 'test-salt' };
let ipN = 1;
export async function call(method, p, { body, headers = {}, ip, host } = {}) {
  const h = new Headers({ 'cf-connecting-ip': ip || '10.0.0.' + (ipN++ % 250), ...headers });
  if (body !== undefined) h.set('content-type', 'application/json');
  const req = new Request((host || 'https://spynx.pages.dev') + p, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const pending = [];
  const res = await worker.fetch(req, env, { waitUntil: (pr) => pending.push(pr), passThroughOnException() {} });
  const text = await res.text();
  await Promise.allSettled(pending);
  let json = null; try { json = JSON.parse(text); } catch (e) {}
  return { status: res.status, headers: res.headers, text, json };
}
export function addressOf(privHex) { const pub = N.secp256k1.getPublicKey(privHex, false); return '0x' + N.bytesToHex(N.keccak_256(pub.slice(1)).slice(-20)); }
export function signPersonal(privHex, message) {
  const bytes = new TextEncoder().encode(message);
  const hash = N.keccak_256(N.concatBytes(new TextEncoder().encode('\x19Ethereum Signed Message:\n' + bytes.length), bytes));
  const sig = N.secp256k1.sign(hash, privHex);
  return '0x' + sig.toCompactHex() + (27 + sig.recovery).toString(16);
}
