/*! SPYNX recover.js v1 — recover the secp256k1 public key that signed an Ethereum transaction.
 *  Pure JS, no imports. Runs in the browser and in the SPYNX engine (Cloudflare Worker) unchanged.
 *  Needs globalThis.QHNoble first (kit/noble.js: @noble/curves 1.4 secp256k1 + @noble/hashes keccak_256, MIT),
 *  or the site bundle globalThis.SXC (@noble/curves 2.x + @noble/hashes 2.x): both APIs are supported.
 *  Exports globalThis.SpynxRecover. Nothing is sent anywhere unless you call fetchTx().
 *
 *  SpynxRecover.fromRpcTx(tx)          tx = eth_getTransactionByHash result (JSON-RPC object)
 *  SpynxRecover.fromRaw(rawHex)        raw signed tx (eth_getRawTransactionByHash result)
 *     → { publicKey '0x04…' (65 bytes), publicKeyCompressed, pubkeyKeccak (keccak256 of the 64-byte X‖Y),
 *         address (last 20 bytes of pubkeyKeccak), from, match (address === from), type, chainId, signingHash,
 *         recoveryBit, txHash, txHashComputed, txHashMatch }
 *  SpynxRecover.proof(publicKey, address) → { pubkeyKeccak, derived, match }   keccak256(pubkey[1:])[12:] == address
 *  SpynxRecover.personal(message, signature) → address that made an EIP-191 personal_sign signature
 *  SpynxRecover.fetchTx(rpcUrl, hash) → Promise<tx>   (eth_getTransactionByHash over fetch)
 *  SpynxRecover.rlpEncode(item) / rlpDecode(bytes), SpynxRecover.checksum(address)
 *
 *  Signing hashes (what the wallet signed):
 *    legacy  v=27/28   keccak(rlp([nonce, gasPrice, gas, to, value, data]))
 *    legacy  EIP-155   keccak(rlp([nonce, gasPrice, gas, to, value, data, chainId, 0, 0]))   v = chainId*2 + 35 + yParity
 *    0x01 EIP-2930     keccak(0x01 ‖ rlp([chainId, nonce, gasPrice, gas, to, value, data, accessList]))
 *    0x02 EIP-1559     keccak(0x02 ‖ rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gas, to, value, data, accessList]))
 *    0x03 EIP-4844     keccak(0x03 ‖ rlp([... 1559 fields ..., maxFeePerBlobGas, blobVersionedHashes]))
 *    0x04 EIP-7702     keccak(0x04 ‖ rlp([... 1559 fields ..., authorizationList]))   auth = [chainId, address, nonce, yParity, r, s]
 *  The tx hash is recomputed from the same fields plus the signature (txHashMatch) to prove the fields were read right. */
(function (G) {
  'use strict';
  var TE = new TextEncoder();
  // crypto backend: window.QHNoble (kit/noble.js, @noble/curves 1.x) or window.SXC (site bundle, @noble/curves 2.x)
  function N() {
    var n = G.QHNoble || G.SXC;
    if (!n || !n.secp256k1 || !n.keccak_256) throw new Error('SpynxRecover needs kit/noble.js (QHNoble) or the site bundle (SXC) loaded first');
    return n;
  }
  function sigFromCompact(hex128) {
    var S = N().secp256k1.Signature;
    return S.fromCompact ? S.fromCompact(hex128) : S.fromBytes(hexToBytes(hex128), 'compact');
  }
  function pointBytes(P, compressed) { return P.toRawBytes ? P.toRawBytes(compressed) : P.toBytes(compressed); }
  function pointFromBytes(b) {
    var sec = N().secp256k1, P = sec.ProjectivePoint || sec.Point;
    return P.fromHex ? P.fromHex(bytesToHex(b).slice(2)) : P.fromBytes(b);
  }

  // ---------- bytes ----------
  function strip0x(h) { return String(h == null ? '' : h).replace(/^0x/i, ''); }
  function hexToBytes(h) {
    var s = strip0x(h);
    if (!/^[0-9a-fA-F]*$/.test(s)) throw new Error('not hex: ' + String(h).slice(0, 20));
    if (s.length % 2) s = '0' + s;
    var out = new Uint8Array(s.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  }
  function bytesToHex(b) { var s = ''; for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16); return '0x' + s; }
  function concat(list) {
    var n = 0, i; for (i = 0; i < list.length; i++) n += list[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < list.length; i++) { out.set(list[i], o); o += list[i].length; }
    return out;
  }
  function big(v) {
    if (v == null || v === '' || v === '0x') return BigInt(0);
    if (typeof v === 'bigint') return v;
    if (typeof v === 'number') return BigInt(v);
    var s = String(v);
    return /^0x/i.test(s) ? BigInt(s) : BigInt(s);
  }
  // integer → minimal big-endian bytes (0 → empty), as RLP wants
  function intBytes(v) {
    var x = big(v);
    if (x < BigInt(0)) throw new Error('negative integer');
    if (x === BigInt(0)) return new Uint8Array(0);
    var h = x.toString(16); if (h.length % 2) h = '0' + h;
    return hexToBytes(h);
  }
  function pad32(h) { var s = strip0x(h).toLowerCase(); if (s.length > 64) throw new Error('value longer than 32 bytes'); while (s.length < 64) s = '0' + s; return s; }
  var keccak = function (b) { return N().keccak_256(b); };

  // ---------- RLP ----------
  function encLen(len, offset) {
    if (len < 56) return Uint8Array.of(offset + len);
    var lb = intBytes(len);
    return concat([Uint8Array.of(offset + 55 + lb.length), lb]);
  }
  function rlpEncode(item) {
    if (Array.isArray(item)) {
      var parts = item.map(rlpEncode), body = concat(parts);
      return concat([encLen(body.length, 0xc0), body]);
    }
    var b = item instanceof Uint8Array ? item : hexToBytes(item);
    if (b.length === 1 && b[0] < 0x80) return b;
    return concat([encLen(b.length, 0x80), b]);
  }
  function rlpDecode(bytes) {
    function readLen(b, pos, n) { var x = 0; for (var i = 0; i < n; i++) x = x * 256 + b[pos + i]; return x; }
    function dec(b, pos) {
      var p = b[pos];
      if (p === undefined) throw new Error('RLP: out of range');
      if (p < 0x80) return { v: b.subarray(pos, pos + 1), end: pos + 1 };
      if (p < 0xb8) { var l = p - 0x80; return { v: b.subarray(pos + 1, pos + 1 + l), end: pos + 1 + l }; }
      if (p < 0xc0) { var ll = p - 0xb7, L = readLen(b, pos + 1, ll); return { v: b.subarray(pos + 1 + ll, pos + 1 + ll + L), end: pos + 1 + ll + L }; }
      var start, end;
      if (p < 0xf8) { start = pos + 1; end = start + (p - 0xc0); }
      else { var ll2 = p - 0xf7; start = pos + 1 + ll2; end = start + readLen(b, pos + 1, ll2); }
      if (end > b.length) throw new Error('RLP: list longer than input');
      var out = [], q = start;
      while (q < end) { var r = dec(b, q); out.push(r.v); q = r.end; }
      return { v: out, end: end };
    }
    var r = dec(bytes, 0);
    if (r.end !== bytes.length) throw new Error('RLP: trailing bytes');
    return r.v;
  }

  // ---------- field encoders (JSON-RPC shape → RLP items) ----------
  function toField(to) { return to == null || to === '' || to === '0x' ? new Uint8Array(0) : hexToBytes(to); }
  function accessList(al) {
    return (al || []).map(function (e) { return [hexToBytes(e.address), (e.storageKeys || []).map(function (k) { return hexToBytes(pad32(k)); })]; });
  }
  function authList(list) {
    return (list || []).map(function (a) {
      var y = a.yParity != null ? a.yParity : a.v;
      return [intBytes(a.chainId), hexToBytes(a.address), intBytes(a.nonce), intBytes(y), intBytes(a.r), intBytes(a.s)];
    });
  }
  function typeOf(tx) { return tx.type == null ? 0 : Number(big(tx.type)); }

  // → { type, chainId, unsigned: RLP items (without signature), prefix, recoveryBit, r, s, sigItems }
  function parts(tx) {
    var type = typeOf(tx), r = big(tx.r), s = big(tx.s), rec, chainId = null, unsigned, sigItems;
    var data = hexToBytes(tx.input != null ? tx.input : tx.data || '0x');
    if (type === 0) {
      var v = big(tx.v);
      var base = [intBytes(tx.nonce), intBytes(tx.gasPrice), intBytes(tx.gas), toField(tx.to), intBytes(tx.value), data];
      if (v === BigInt(27) || v === BigInt(28)) { rec = Number(v - BigInt(27)); unsigned = base; }
      else if (v >= BigInt(35)) {
        chainId = (v - BigInt(35)) / BigInt(2); rec = Number((v - BigInt(35)) % BigInt(2));
        unsigned = base.concat([intBytes(chainId), new Uint8Array(0), new Uint8Array(0)]);
      } else throw new Error('legacy transaction with an unexpected v (' + v + ')');
      sigItems = base.concat([intBytes(v), intBytes(r), intBytes(s)]);
      return { type: 0, chainId: chainId, unsigned: unsigned, prefix: null, recoveryBit: rec, r: r, s: s, signed: sigItems };
    }
    if (type > 4) throw new Error('transaction type 0x' + type.toString(16) + ' is not signed by a user key (chain-internal type)');
    chainId = big(tx.chainId);
    var y = tx.yParity != null ? big(tx.yParity) : big(tx.v);
    if (y >= BigInt(27)) y -= BigInt(27);
    if (y > BigInt(1)) throw new Error('bad yParity');
    rec = Number(y);
    var al = accessList(tx.accessList);
    if (type === 1) unsigned = [intBytes(chainId), intBytes(tx.nonce), intBytes(tx.gasPrice), intBytes(tx.gas), toField(tx.to), intBytes(tx.value), data, al];
    else {
      unsigned = [intBytes(chainId), intBytes(tx.nonce), intBytes(tx.maxPriorityFeePerGas), intBytes(tx.maxFeePerGas), intBytes(tx.gas), toField(tx.to), intBytes(tx.value), data, al];
      if (type === 3) unsigned = unsigned.concat([intBytes(tx.maxFeePerBlobGas), (tx.blobVersionedHashes || []).map(function (h) { return hexToBytes(pad32(h)); })]);
      if (type === 4) unsigned = unsigned.concat([authList(tx.authorizationList)]);
    }
    return { type: type, chainId: chainId, unsigned: unsigned, prefix: Uint8Array.of(type), recoveryBit: rec, r: r, s: s,
      signed: unsigned.concat([intBytes(rec), intBytes(r), intBytes(s)]) };
  }
  function withPrefix(prefix, body) { return prefix ? concat([prefix, body]) : body; }

  function recoverFrom(p, from, txHash) {
    var signingHash = keccak(withPrefix(p.prefix, rlpEncode(p.unsigned)));
    var sig = sigFromCompact(pad32(p.r.toString(16)) + pad32(p.s.toString(16))).addRecoveryBit(p.recoveryBit);
    var point = sig.recoverPublicKey(signingHash);
    var pub = pointBytes(point, false), comp = pointBytes(point, true);
    var h = keccak(pub.subarray(1));
    var address = bytesToHex(h.subarray(12));
    var computed = bytesToHex(keccak(withPrefix(p.prefix, rlpEncode(p.signed))));
    var f = from ? String(from).toLowerCase() : null;
    return {
      publicKey: bytesToHex(pub), publicKeyCompressed: bytesToHex(comp), pubkeyKeccak: bytesToHex(h), address: address,
      from: f, match: f ? f === address : null, type: p.type, chainId: p.chainId == null ? null : Number(p.chainId),
      signingHash: bytesToHex(signingHash), recoveryBit: p.recoveryBit,
      txHash: txHash ? String(txHash).toLowerCase() : null, txHashComputed: computed, txHashMatch: txHash ? computed === String(txHash).toLowerCase() : null,
    };
  }
  function fromRpcTx(tx) {
    if (!tx || typeof tx !== 'object') throw new Error('no transaction');
    return recoverFrom(parts(tx), tx.from, tx.hash);
  }
  // raw signed transaction bytes → same result (from = null unless given)
  function fromRaw(rawHex, from) {
    var b = hexToBytes(rawHex), type = 0, items;
    if (b.length && b[0] <= 0x7f) { type = b[0]; items = rlpDecode(b.subarray(1)); } else items = rlpDecode(b);
    var hx = function (x) { return bytesToHex(x); };
    var tx;
    if (type === 0) tx = { type: '0x0', nonce: hx(items[0]), gasPrice: hx(items[1]), gas: hx(items[2]), to: items[3].length ? hx(items[3]) : null, value: hx(items[4]), input: hx(items[5]), v: hx(items[6]), r: hx(items[7]), s: hx(items[8]) };
    else {
      var al = function (x) { return x.map(function (e) { return { address: hx(e[0]), storageKeys: e[1].map(hx) }; }); };
      var i = 0;
      tx = { type: '0x' + type.toString(16), chainId: hx(items[i++]), nonce: hx(items[i++]) };
      if (type === 1) tx.gasPrice = hx(items[i++]); else { tx.maxPriorityFeePerGas = hx(items[i++]); tx.maxFeePerGas = hx(items[i++]); }
      tx.gas = hx(items[i++]); tx.to = items[i].length ? hx(items[i]) : null; i++;
      tx.value = hx(items[i++]); tx.input = hx(items[i++]); tx.accessList = al(items[i++]);
      if (type === 3) { tx.maxFeePerBlobGas = hx(items[i++]); tx.blobVersionedHashes = items[i++].map(hx); }
      if (type === 4) tx.authorizationList = items[i++].map(function (a) { return { chainId: hx(a[0]), address: hx(a[1]), nonce: hx(a[2]), yParity: hx(a[3]), r: hx(a[4]), s: hx(a[5]) }; });
      tx.yParity = hx(items[i++]); tx.r = hx(items[i++]); tx.s = hx(items[i++]);
    }
    tx.from = from || null;
    tx.hash = bytesToHex(keccak(b));
    var out = recoverFrom(parts(tx), from, tx.hash);
    out.tx = tx;
    return out;
  }

  // keccak256(pubkey without the 0x04 prefix)[12:] == address
  function proof(publicKey, address) {
    var pub = hexToBytes(publicKey);
    if (pub.length === 33) pub = pointBytes(pointFromBytes(pub), false);
    if (pub.length !== 65 || pub[0] !== 4) throw new Error('public key must be 65 bytes 0x04… (or 33 bytes compressed)');
    var h = keccak(pub.subarray(1)), derived = bytesToHex(h.subarray(12));
    return { pubkeyKeccak: bytesToHex(h), derived: derived, match: address ? derived === String(address).toLowerCase() : null };
  }
  function personalHash(message) {
    var m = typeof message === 'string' ? TE.encode(message) : message;
    return keccak(concat([TE.encode('\x19Ethereum Signed Message:\n' + m.length), m]));
  }
  function personal(message, signature) {
    var s = strip0x(signature);
    if (!/^[0-9a-fA-F]{130}$/.test(s)) throw new Error('signature must be 65 bytes of hex');
    var v = parseInt(s.slice(128, 130), 16); if (v >= 27) v -= 27;
    if (v !== 0 && v !== 1) throw new Error('bad recovery byte');
    var pub = pointBytes(sigFromCompact(s.slice(0, 128)).addRecoveryBit(v).recoverPublicKey(personalHash(message)), false);
    return bytesToHex(keccak(pub.subarray(1)).subarray(12));
  }
  function checksum(address) {
    var a = strip0x(address).toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(a)) throw new Error('not an address');
    var h = bytesToHex(keccak(TE.encode(a))).slice(2), out = '0x';
    for (var i = 0; i < 40; i++) out += parseInt(h[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
    return out;
  }
  function fetchTx(rpcUrl, hash) {
    return fetch(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionByHash', params: [hash] }) })
      .then(function (r) { return r.json(); }).then(function (j) { if (!j || !j.result) throw new Error((j && j.error && j.error.message) || 'transaction not found'); return j.result; });
  }

  G.SpynxRecover = { version: 1, fromRpcTx: fromRpcTx, fromRaw: fromRaw, proof: proof, personal: personal, personalHash: personalHash, checksum: checksum,
    fetchTx: fetchTx, rlpEncode: rlpEncode, rlpDecode: rlpDecode, hexToBytes: hexToBytes, bytesToHex: bytesToHex, concat: concat, keccak: keccak };
})(typeof globalThis !== 'undefined' ? globalThis : this);
