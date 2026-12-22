/*! SPYNX verify.js v1 — check SPYNX data yourself: response receipts, Q-Seed pulses, Fair Pick, Q-Bind bindings.
 *  Pure JS, no imports. Runs in the browser and in the SPYNX engine unchanged (the engine uses these same functions).
 *  Needs, loaded first: kit/noble.js (or the site's SXC bundle), kit/recover.js, and for Q-Bind kit/pq.js (or SXC).
 *  Exports globalThis.SpynxVerify. Nothing is sent anywhere.
 *
 *  SpynxVerify.receipt(rawTextOrObject, signerAddress?) → { valid, bodyMatch, recovered, signerMatch, at, path, reason }
 *  SpynxVerify.seedOf(qrngHex, blockHash, prevSeed) → '0x…'  keccak256(qrng ‖ blockHash ‖ prevSeed), 32 bytes each
 *  SpynxVerify.pulse(pulse, prevPulse?, signerAddress?) → { valid, seedMatch, sigValid, linkMatch, reason }
 *  SpynxVerify.pick(seed, entries, count) → [{ k, index, entry }]   winner k = keccak256(seed ‖ uint32be(k)) mod remaining
 *  SpynxVerify.bindMessage(fields) / parseBind(message) / bind({ message, walletSig, pqPub, pqSig }) */
(function (G) {
  'use strict';
  var TE = new TextEncoder();
  var ISSUER = 'spynx.xyz', ZERO32 = '0x' + new Array(65).join('0');
  function R() { if (!G.SpynxRecover) throw new Error('load kit/recover.js first'); return G.SpynxRecover; }
  function PQ() { var p = G.SpynxPQ || G.SXC; if (!p || !p.ml_dsa65 || !p.sha3_256) throw new Error('load kit/pq.js (SpynxPQ) or the SXC bundle first'); return p; }
  function hex(b) { return R().bytesToHex(b); }
  function bytes32(h, what) {
    var s = String(h || '');
    if (!/^0x[0-9a-fA-F]{64}$/.test(s)) throw new Error((what || 'value') + ' must be 0x + 64 hex');
    return R().hexToBytes(s);
  }
  function keccakHex(x) { return hex(R().keccak(typeof x === 'string' ? TE.encode(x) : x)); }
  function canonical(v) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    if (typeof v === 'object') return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
    return JSON.stringify(v);
  }
  function blob(s, what) {   // hex (0x optional) or base64 → bytes
    var t = String(s || '').trim();
    if (/^(0x)?[0-9a-fA-F]+$/.test(t) && (t.replace(/^0x/, '').length % 2 === 0)) return R().hexToBytes(t);
    if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(t)) {
      var b = atob(t.replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(b.length);
      for (var i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
      return out;
    }
    throw new Error((what || 'value') + ' must be hex (or base64)');
  }

  // ---------- response receipts ----------
  // body = the exact JSON text of the response without its last key "receipt"
  function bodyOf(raw) {
    var i = raw.lastIndexOf(',"receipt":');
    if (i > 0) return raw.slice(0, i) + '}';
    if (raw.indexOf('{"receipt":') === 0) return '{}';
    throw new Error('no receipt in this response');
  }
  function receipt(input, signer) {
    var out = { valid: false, bodyMatch: false, recovered: null, signerMatch: null, at: null, path: null, reason: '' };
    try {
      var body, rc;
      if (typeof input === 'string') { body = bodyOf(input); rc = JSON.parse(input).receipt; }
      else {
        rc = input && input.receipt;
        var rest = {}; for (var k in input) if (Object.prototype.hasOwnProperty.call(input, k) && k !== 'receipt') rest[k] = input[k];
        body = JSON.stringify(rest);
      }
      if (!rc || typeof rc.message !== 'string' || typeof rc.signature !== 'string') { out.reason = 'No receipt: it needs message and signature.'; return out; }
      var m = JSON.parse(rc.message);
      out.at = m.at; out.path = m.path;
      if (m.issuer !== ISSUER || m.v !== 1) { out.reason = 'Not a SPYNX v1 receipt.'; return out; }
      if (canonical(m) !== rc.message) { out.reason = 'The receipt message is not canonical JSON.'; return out; }
      out.bodyMatch = keccakHex(body) === String(m.body).toLowerCase();
      out.recovered = R().personal(rc.message, rc.signature);
      var want = String(signer || rc.signer || '').toLowerCase();
      out.signerMatch = out.recovered === want;
      if (!out.bodyMatch) { out.reason = 'The body hash does not match: the response was changed after signing.'; return out; }
      if (!out.signerMatch) { out.reason = 'Signed by ' + out.recovered + ', not by ' + want + '.'; return out; }
      out.valid = true; out.reason = signer ? 'Signed by the SPYNX engine signer.' : 'Signature matches the signer named in the receipt (compare it with the published engine signer).';
      return out;
    } catch (e) { out.reason = 'Could not check it: ' + (e && e.message ? e.message : e); return out; }
  }
  // any signed statement { signer, message, signature } (binding receipts, pulse signatures)
  function statement(st, signer) {
    try {
      var rec = R().personal(st.message, st.signature), want = String(signer || st.signer || '').toLowerCase();
      return { valid: rec === want, recovered: rec, data: JSON.parse(st.message) };
    } catch (e) { return { valid: false, recovered: null, data: null, reason: String(e && e.message || e) }; }
  }

  // ---------- Q-Seed ----------
  function seedOf(qrngHex, blockHash, prevSeed) {
    return keccakHex(R().concat([bytes32(qrngHex, 'qrngHex'), bytes32(blockHash, 'blockHash'), bytes32(prevSeed || ZERO32, 'prevSeed')]));
  }
  function pulseStatement(p) {
    return { block: p.block, blockHash: p.blockHash, hour: p.hour, issuer: ISSUER, kind: 'q-seed', n: p.n, prevSeed: p.prevSeed, qrngHex: p.qrngHex, qrngSource: p.qrngSource, seed: p.seed, v: 1 };
  }
  function pulse(p, prev, signer) {
    var out = { valid: false, seedMatch: false, sigValid: false, linkMatch: null, reason: '' };
    try {
      out.seedMatch = seedOf(p.qrngHex, p.blockHash, p.prevSeed) === String(p.seed).toLowerCase();
      if (p.n === 0) out.linkMatch = p.prevSeed === ZERO32;
      else if (prev) out.linkMatch = prev.n === p.n - 1 && String(prev.seed).toLowerCase() === String(p.prevSeed).toLowerCase();
      var rec = R().personal(canonical(pulseStatement(p)), p.sig);
      out.sigValid = rec === String(signer || p.signer).toLowerCase();
      out.valid = out.seedMatch && out.sigValid && out.linkMatch !== false;
      out.reason = !out.seedMatch ? 'seed ≠ keccak256(qrng ‖ blockHash ‖ prevSeed)' : !out.sigValid ? 'signature is not by the engine signer' : out.linkMatch === false ? 'prevSeed does not match the previous pulse' : 'ok';
    } catch (e) { out.reason = String(e && e.message || e); }
    return out;
  }
  function u32be(k) { return Uint8Array.of((k >>> 24) & 255, (k >>> 16) & 255, (k >>> 8) & 255, k & 255); }
  // deterministic draw without replacement: for k = 0, 1, … winner = remaining[keccak256(seed ‖ uint32be(k)) mod remaining.length]
  function pick(seed, entries, count) {
    var s = bytes32(seed, 'seed'), rem = entries.map(function (e, i) { return { index: i, entry: e }; }), out = [];
    var n = Math.min(Math.max(0, count | 0), rem.length);
    for (var k = 0; k < n; k++) {
      var h = BigInt(keccakHex(R().concat([s, u32be(k)])));
      var j = Number(h % BigInt(rem.length));
      var w = rem.splice(j, 1)[0];
      out.push({ k: k, index: w.index, entry: w.entry });
    }
    return out;
  }

  // ---------- Q-Bind ----------
  var BIND_HEAD = 'SPYNX Q-Bind v1', ISO_S = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  function isoSeconds(t) { return new Date(t * 1000).toISOString().replace('.000Z', 'Z'); }
  function bindMessage(f) {
    return [BIND_HEAD, 'wallet: ' + String(f.wallet).toLowerCase(), 'chain: 4663', 'pq-alg: ML-DSA-65', 'pq-pubkey-sha3-256: ' + String(f.pqPubSha3).toLowerCase(),
      'robinhood-block: ' + Number(f.block) + ' ' + String(f.blockHash).toLowerCase(), 'issued: ' + (typeof f.issued === 'number' ? isoSeconds(f.issued) : f.issued)].join('\n');
  }
  function parseBind(message) {
    if (typeof message !== 'string') throw new Error('message must be a string');
    if (/\r/.test(message)) throw new Error('use \\n line endings (no \\r)');
    var L = message.split('\n');
    if (L.length !== 7) throw new Error('the message must have exactly 7 lines and no trailing newline');
    if (L[0] !== BIND_HEAD) throw new Error('line 1 must be "' + BIND_HEAD + '"');
    var m;
    if (!(m = /^wallet: (0x[0-9a-f]{40})$/.exec(L[1]))) throw new Error('line 2 must be "wallet: 0x<lowercase address>"');
    var wallet = m[1];
    if (L[2] !== 'chain: 4663') throw new Error('line 3 must be "chain: 4663"');
    if (L[3] !== 'pq-alg: ML-DSA-65') throw new Error('line 4 must be "pq-alg: ML-DSA-65"');
    if (!(m = /^pq-pubkey-sha3-256: (0x[0-9a-f]{64})$/.exec(L[4]))) throw new Error('line 5 must be "pq-pubkey-sha3-256: 0x<64 lowercase hex>"');
    var pqPubSha3 = m[1];
    if (!(m = /^robinhood-block: (0|[1-9][0-9]{0,15}) (0x[0-9a-f]{64})$/.exec(L[5]))) throw new Error('line 6 must be "robinhood-block: <decimal> 0x<64 lowercase hex>"');
    var block = Number(m[1]), blockHash = m[2];
    if (!(m = /^issued: (.+)$/.exec(L[6])) || !ISO_S.test(m[1])) throw new Error('line 7 must be "issued: YYYY-MM-DDTHH:MM:SSZ"');
    var t = Date.parse(m[1]) / 1000;
    if (!Number.isFinite(t) || isoSeconds(t) !== m[1]) throw new Error('issued is not a real UTC time');
    return { wallet: wallet, chain: 4663, pqAlg: 'ML-DSA-65', pqPubSha3: pqPubSha3, block: block, blockHash: blockHash, issued: m[1], issuedTs: t };
  }
  function sha3hex(b) { return hex(PQ().sha3_256(b)); }
  // signature checks only; the engine also checks the block on chain and the time window
  function bind(b) {
    var out = { valid: false, fields: null, walletSigValid: false, recovered: null, pqPubHashMatch: false, pqSigValid: false, reason: '' };
    try {
      out.fields = parseBind(b.message);
      out.recovered = R().personal(b.message, b.walletSig);
      out.walletSigValid = out.recovered === out.fields.wallet;
      var pub = blob(b.pqPub || b.pqPublicKey, 'pqPub'), sig = blob(b.pqSig, 'pqSig');
      if (pub.length !== 1952) throw new Error('an ML-DSA-65 public key is 1952 bytes (got ' + pub.length + ')');
      if (sig.length !== 3309) throw new Error('an ML-DSA-65 signature is 3309 bytes (got ' + sig.length + ')');
      out.pqPubHashMatch = sha3hex(pub) === out.fields.pqPubSha3;
      out.pqSigValid = !!PQ().ml_dsa65.verify(sig, TE.encode(b.message), pub);
      out.valid = out.walletSigValid && out.pqPubHashMatch && out.pqSigValid;
      out.reason = !out.walletSigValid ? 'the wallet signature recovers to ' + out.recovered + ', not to the wallet in the message'
        : !out.pqPubHashMatch ? 'sha3-256(pqPub) does not match the message' : !out.pqSigValid ? 'the ML-DSA-65 signature is not valid for this message and key' : 'ok';
    } catch (e) { out.reason = String(e && e.message || e); }
    return out;
  }

  G.SpynxVerify = { version: 1, ISSUER: ISSUER, ZERO32: ZERO32, canonical: canonical, keccakHex: keccakHex, bodyOf: bodyOf, receipt: receipt, statement: statement,
    seedOf: seedOf, pulseStatement: pulseStatement, pulse: pulse, pick: pick, bindMessage: bindMessage, parseBind: parseBind, bind: bind, sha3hex: sha3hex, blob: blob, isoSeconds: isoSeconds };
})(typeof globalThis !== 'undefined' ? globalThis : this);
