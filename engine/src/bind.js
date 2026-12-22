/* SPYNX engine · Q-Bind: bind an ML-DSA-65 public key to a wallet with two signatures; public registry. */

const BIND_MAX_AGE = 1800;     // the named Robinhood block may be at most 30 min old
const BIND_SKEW = 600;         // issued must be within ±10 min of the engine clock
const BIND_PER_WALLET = 20;
const BIND_ID = /^qb_[0-9a-f]{20}$/;

function bindingStatement(r) {
  return { accepted: r.created, block: r.block, blockHash: r.block_hash, blockTime: r.block_time, id: r.id, issued: iso(r.issued), issuer: ISSUER, kind: 'q-bind',
    messageKeccak: keccakHex(r.message), pqAlg: r.pq_alg, pqPubSha3: r.pq_pub_sha3, v: 1, wallet: r.wallet };
}
function bindingView(r, full) {
  const v = { id: r.id, wallet: r.wallet, pqAlg: r.pq_alg, pqPubSha3: r.pq_pub_sha3, block: r.block, blockHash: r.block_hash, blockTime: r.block_time,
    issued: iso(r.issued), accepted: r.created, url: SITE_URL + '/registry#' + r.id,
    claim: 'Whoever controlled ' + r.wallet + ' and this ML-DSA-65 key signed this message no earlier than Robinhood block ' + r.block + ' and no later than ' + iso(r.created) + '.' };
  if (full) {
    v.message = r.message; v.walletSig = r.wallet_sig; v.pqPub = r.pq_pub; v.pqSig = r.pq_sig;
    v.bindingReceipt = { signer: r.signer, message: SpynxVerify.canonical(bindingStatement(r)), signature: r.receipt_sig };
  }
  return v;
}

async function apiBind(cx, b) {
  limit(cx, 'bind', 10, 60000);
  const pqPubIn = b.pqPub != null ? b.pqPub : b.pqPublicKey;
  if (typeof b.message !== 'string' || typeof b.walletSig !== 'string' || typeof pqPubIn !== 'string' || typeof b.pqSig !== 'string')
    throw new E(400, 'bad_request', 'Send JSON { message, walletSig, pqPub, pqSig } (pqPub and pqSig as hex).');
  let f;
  try { f = SpynxVerify.parseBind(b.message); } catch (e) { throw new E(400, 'bad_message', 'The message is not a SPYNX Q-Bind v1 message: ' + e.message + '.'); }
  if (b.wallet != null && String(b.wallet).toLowerCase() !== f.wallet) throw new E(400, 'wallet_mismatch', 'wallet does not match the wallet line of the message.');
  const now = nowS();
  if (Math.abs(now - f.issuedTs) > BIND_SKEW) throw new E(400, 'stale_issued', 'issued must be within 10 minutes of now (engine time ' + iso(now) + '). Build a fresh message.');
  const v = SpynxVerify.bind({ message: b.message, walletSig: b.walletSig, pqPub: pqPubIn, pqSig: b.pqSig });
  if (!v.walletSigValid) throw new E(400, 'bad_wallet_sig', 'The wallet signature does not recover to ' + f.wallet + (v.recovered ? ' (it recovers to ' + v.recovered + ')' : '') + '. Sign the exact message with personal_sign.');
  if (!v.pqPubHashMatch) throw new E(400, 'pq_hash_mismatch', v.reason.startsWith('an ML-DSA') ? v.reason : 'sha3-256(pqPub) does not match the pq-pubkey-sha3-256 line.');
  if (!v.pqSigValid) throw new E(400, 'bad_pq_sig', v.reason.startsWith('an ML-DSA') ? v.reason : 'The ML-DSA-65 signature is not valid for this message and public key (pure ML-DSA, empty context, UTF-8 message).');
  // the block must exist with that hash and be ≤ 30 min old
  let blk;
  try { blk = await rpc(cx, ROBINHOOD, 'eth_getBlockByNumber', ['0x' + f.block.toString(16), false], { tries: 2 }); }
  catch (e) { throw new E(502, 'upstream', 'Could not read Robinhood Chain to check the block. Try again.'); }
  if (!blk) throw new E(400, 'bad_block', 'Robinhood block ' + f.block + ' does not exist (yet).');
  if (String(blk.hash).toLowerCase() !== f.blockHash) throw new E(400, 'bad_block', 'Block ' + f.block + ' has hash ' + String(blk.hash).toLowerCase() + ', not the one in the message.');
  const bt = num(blk.timestamp);
  if (now - bt > BIND_MAX_AGE) throw new E(400, 'old_block', 'Block ' + f.block + ' is ' + Math.round((now - bt) / 60) + ' minutes old; use a block from the last 30 minutes.');
  const id = 'qb_' + keccakHex(b.message).slice(2, 22);
  const env = cx.env;
  const have = await env.DB.prepare('SELECT * FROM bindings WHERE id = ?').bind(id).first();
  if (have) return { id, existing: true, binding: bindingView(have, true), bindingReceipt: bindingView(have, true).bindingReceipt };
  const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM bindings WHERE wallet = ?').bind(f.wallet).first();
  if (cnt && cnt.n >= BIND_PER_WALLET) throw new E(429, 'too_many', 'This wallet already has ' + BIND_PER_WALLET + ' bindings.');
  const s = signerOf(env);
  if (!s) throw new E(503, 'unavailable', 'The engine signer is not configured.');
  const row = { id, wallet: f.wallet, pq_alg: 'ML-DSA-65', pq_pub: '0x' + NB.bytesToHex(SpynxVerify.blob(pqPubIn)), pq_pub_sha3: f.pqPubSha3, pq_sig: '0x' + NB.bytesToHex(SpynxVerify.blob(b.pqSig)),
    wallet_sig: String(b.walletSig).toLowerCase().startsWith('0x') ? String(b.walletSig).toLowerCase() : '0x' + String(b.walletSig).toLowerCase(),
    message: b.message, block: f.block, block_hash: f.blockHash, block_time: bt, issued: f.issuedTs, created: now, signer: s.address, receipt_sig: '' };
  row.receipt_sig = personalSign(s.k, SpynxVerify.canonical(bindingStatement(row)));
  await env.DB.prepare('INSERT OR IGNORE INTO bindings (id, wallet, pq_alg, pq_pub, pq_pub_sha3, pq_sig, wallet_sig, message, block, block_hash, block_time, issued, created, signer, receipt_sig) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(row.id, row.wallet, row.pq_alg, row.pq_pub, row.pq_pub_sha3, row.pq_sig, row.wallet_sig, row.message, row.block, row.block_hash, row.block_time, row.issued, row.created, row.signer, row.receipt_sig).run();
  const view = bindingView(row, true);
  return { id, existing: false, binding: view, bindingReceipt: view.bindingReceipt };
}

async function apiBindLookup(cx, key) {
  const env = cx.env;
  if (BIND_ID.test(key)) {
    const r = await env.DB.prepare('SELECT * FROM bindings WHERE id = ?').bind(key).first();
    if (!r) throw new E(404, 'not_found', 'No binding with that id.');
    return { binding: bindingView(r, true), ts: nowS() };
  }
  const wallet = checkAddress(key, 'wallet');
  const rows = await env.DB.prepare('SELECT * FROM bindings WHERE wallet = ? ORDER BY created DESC, id DESC LIMIT 20').bind(wallet).all();
  const list = (rows.results || []).map((r) => bindingView(r, true));
  return { wallet, count: list.length, bound: list.length > 0, bindings: list, ts: nowS() };
}

async function apiRegistry(cx, url) {
  const sp = url.searchParams, full = sp.get('full') === '1';
  const lim = clampInt(sp.get('limit'), 1, full ? 10 : 100, full ? 10 : 50);
  const cur = String(sp.get('cursor') || '');
  let q;
  if (cur) {
    const m = /^(\d{1,12})\.(qb_[0-9a-f]{20})$/.exec(cur);
    if (!m) throw new E(400, 'bad_request', 'cursor is the nextCursor value of a previous page.');
    q = cx.env.DB.prepare('SELECT * FROM bindings WHERE created < ? OR (created = ? AND id < ?) ORDER BY created DESC, id DESC LIMIT ?').bind(Number(m[1]), Number(m[1]), m[2], lim + 1);
  } else q = cx.env.DB.prepare('SELECT * FROM bindings ORDER BY created DESC, id DESC LIMIT ?').bind(lim + 1);
  const rows = (await q.all()).results || [];
  const more = rows.length > lim, page = rows.slice(0, lim);
  const total = await cx.env.DB.prepare('SELECT COUNT(*) AS n FROM bindings').first();
  return { total: total ? total.n : 0, items: page.map((r) => bindingView(r, full)), nextCursor: more ? page[page.length - 1].created + '.' + page[page.length - 1].id : null, ts: nowS() };
}
