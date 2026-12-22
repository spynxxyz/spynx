/* SPYNX engine · MCP server: Streamable HTTP, JSON-RPC 2.0, JSON responses, no state, no key.
   Each tool result (structuredContent) carries its own signed receipt, like the REST API. */

const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const A40 = { type: 'string', pattern: '^0x[0-9a-fA-F]{40}$' };
const MCP_TOOLS = [
  { name: 'scan_address', title: 'Q-Scan an address', annotations: { readOnlyHint: true, openWorldHint: true },
    description: 'Quantum-exposure scan of an EVM address on Robinhood Chain (4663), Ethereum, Arbitrum and Base: nonce, balances, kind (EOA / contract / EIP-7702 delegated), whether its public key is already on-chain (EXPOSED), first/sample transaction, the recovered secp256k1 public key with proof, Robinhood Chain token balances, value at risk, and a Q-Grade A–F with reasons.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['address'], properties: { address: { ...A40, description: 'The address to scan' } } } },
  { name: 'token_radar', title: 'Token Radar', annotations: { readOnlyHint: true, openWorldHint: true },
    description: 'Robinhood Chain token check: Pons launch settings read live (quote, fee recipient, creator tax, stage, deployer, buyback, socials), market data (24 h volume, liquidity and buys/sells summed over all the token\'s pairs; price and change from the most liquid pair), top holders labelled (pool, deployer, fee recipient, contract) with quantum-exposure status, % of supply in exposed wallets, top-10 concentration, deployer share and flags.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['ca'], properties: { ca: { ...A40, description: 'Token contract address on Robinhood Chain' } } } },
  { name: 'launch_feed', title: 'Pons launch feed', annotations: { readOnlyHint: true, openWorldHint: true },
    description: 'Newest (or highest-volume) Pons launches on Robinhood Chain, normalised: address, name, symbol, stage, age, market cap, 24 h volume summed over all the token\'s Robinhood Chain pairs (volScope, pairs, liqUsd; "main pool" when only the most liquid pair was read so far), trades, creator tax, quote, fee recipient type.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      sort: { type: 'string', enum: ['new', 'volume', 'mcap'], description: 'Default new' }, limit: { type: 'integer', minimum: 1, maximum: 40, description: 'Default 20' },
      stage: { type: 'string', enum: ['curve', 'graduated'] }, quote: { type: 'string', enum: ['eth', 'other'] },
      maxTax: { type: 'integer', minimum: 0, description: 'Maximum creator tax in basis points' }, minVol: { type: 'number', minimum: 0, description: 'Minimum 24 h volume in USD (all pairs)' } } } },
  { name: 'latest_seed', title: 'Latest Q-Seed pulse', annotations: { readOnlyHint: true, openWorldHint: true },
    description: 'The latest hourly Q-Seed pulse: 32 bytes from a public quantum random number generator + the latest Robinhood Chain block hash + the previous seed, hashed (keccak256), chained and signed by the SPYNX engine key.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { n: { type: 'integer', minimum: 0, description: 'A pulse number instead of the latest' } } } },
  { name: 'verify_binding', title: 'Verify a Q-Bind binding', annotations: { readOnlyHint: true },
    description: 'Look up the post-quantum (ML-DSA-65) key bindings of a wallet or a binding id, re-verifying both signatures; or verify a binding you pass in (message, walletSig, pqPub, pqSig) without storing it.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      address: { ...A40, description: 'Wallet to look up' }, id: { type: 'string', pattern: '^qb_[0-9a-f]{20}$', description: 'Binding id' },
      message: { type: 'string' }, walletSig: { type: 'string' }, pqPub: { type: 'string' }, pqSig: { type: 'string' } } } },
];

function reverify(b) {
  const v = SpynxVerify.bind({ message: b.message, walletSig: b.walletSig, pqPub: b.pqPub, pqSig: b.pqSig });
  const rc = b.bindingReceipt ? SpynxVerify.statement(b.bindingReceipt) : null;
  return { walletSigValid: v.walletSigValid, pqPubHashMatch: v.pqPubHashMatch, pqSigValid: v.pqSigValid, receiptSigner: rc ? rc.recovered : null, valid: v.valid, reason: v.reason };
}
const slim = (b) => { const { pqPub, pqSig, ...rest } = b; return rest; };

async function mcpTool(cx, name, a) {
  a = a && typeof a === 'object' ? a : {};
  if (name === 'scan_address') { limit(cx, 'scan', 20, 60000); return scanAddress(cx, a.address); }
  if (name === 'token_radar') { limit(cx, 'token', 30, 60000); return apiToken(cx, new URL('https://x/?ca=' + encodeURIComponent(String(a.ca || '')))); }
  if (name === 'launch_feed') {
    const u = new URL('https://x/');
    u.searchParams.set('limit', String(Number.isInteger(a.limit) ? a.limit : 20));
    for (const k of ['sort', 'stage', 'quote', 'maxTax', 'minVol']) if (a[k] != null) u.searchParams.set(k, String(a[k]));
    return apiFeed(cx, u);
  }
  if (name === 'latest_seed') return a.n != null ? apiSeedOne(cx, String(a.n)) : apiSeedLatest(cx);
  if (name === 'verify_binding') {
    if (a.message) {
      const v = SpynxVerify.bind({ message: a.message, walletSig: a.walletSig, pqPub: a.pqPub, pqSig: a.pqSig });
      return { checked: 'signatures only (not stored; the block and time window are checked by POST /api/bind)', ...v };
    }
    const key = a.id || a.address;
    if (!key) throw new E(400, 'bad_request', 'Give address, id, or message + walletSig + pqPub + pqSig.');
    const r = await apiBindLookup(cx, String(key));
    if (r.binding) return { binding: slim(r.binding), verified: reverify(r.binding) };
    return { wallet: r.wallet, count: r.count, bound: r.bound, bindings: r.bindings.map((b) => ({ ...slim(b), verified: reverify(b) })) };
  }
  throw new E(400, 'bad_request', 'Unknown tool: ' + name);
}

async function mcpOne(cx, msg) {
  const isNote = !msg || msg.id === undefined, id = isNote ? null : msg.id;
  const ok = (result) => ({ jsonrpc: '2.0', id, result });
  const bad = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return isNote ? null : bad(-32600, 'Invalid request');
  if (isNote) return null;
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return ok({ protocolVersion: MCP_VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : MCP_VERSIONS[1], capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'spynx', title: 'SPYNX', version: ENGINE_VERSION },
        instructions: 'SPYNX is a quantum-readiness terminal for Robinhood Chain. scan_address tells you whether an address has already published its public key (any signed transaction does) and how much value sits behind it; token_radar reads a token\'s Pons settings live and the exposure of its top holders; launch_feed lists new Pons launches; latest_seed returns the hourly quantum-randomness pulse; verify_binding checks post-quantum key bindings. No key needed. Every tool result carries an EIP-191 receipt signed by the SPYNX engine key.' });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: MCP_TOOLS });
    case 'tools/call': {
      const name = String(p.name || '');
      if (!MCP_TOOLS.some((t) => t.name === name)) return bad(-32602, 'Unknown tool: ' + name);
      try {
        const data = await mcpTool(cx, name, p.arguments);
        const body = JSON.stringify(data);
        const rc = receiptFor(cx.env, 'mcp:' + name, body);
        const sc = rc ? { ...data, receipt: rc } : data;
        return ok({ content: [{ type: 'text', text: JSON.stringify(sc) }], structuredContent: sc, isError: false });
      } catch (e) {
        const m = e instanceof E ? e.message : 'The tool failed. Try again.';
        if (!(e instanceof E)) console.log('mcp tool error', String(e && e.message || e).slice(0, 200));
        return ok({ content: [{ type: 'text', text: m }], isError: true });
      }
    }
    case 'resources/list': return ok({ resources: [] });
    case 'prompts/list': return ok({ prompts: [] });
    default: return bad(-32601, 'Method not found: ' + msg.method);
  }
}
async function mcp(cx) {
  const request = cx.req;
  const raw = (obj, status = 200, h = {}) => new Response(JSON.stringify(obj), { status, headers: { ...BASE_HEADERS, 'cache-control': 'no-store', ...h } });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method === 'DELETE') return new Response(null, { status: 204, headers: CORS });
  if (request.method === 'GET') return J(cx, { error: { message: 'This MCP server answers POST JSON-RPC (Streamable HTTP, JSON responses). No event stream is offered.', code: 'bad_request' } }, 405, { allow: 'POST, OPTIONS' });
  if (request.method !== 'POST') return J(cx, { error: { message: 'POST JSON-RPC to /mcp.', code: 'bad_request' } }, 405);
  limit(cx, 'mcp', 60, 60000);
  const t = await request.text();
  if (t.length > 200000) return raw({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } }, 413);
  const body = jp(t, undefined);
  if (body === undefined) return raw({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  const list = Array.isArray(body) ? body.slice(0, 10) : [body];
  const out = [];
  for (const m of list) { const r = await mcpOne(cx, m); if (r) out.push(r); }   // one at a time: they share the subrequest budget
  const h = {};
  if (list.some((m) => m && m.method === 'initialize')) h['mcp-session-id'] = randHex(16);
  if (!out.length) return new Response(null, { status: 202, headers: { ...CORS, ...h } });
  return raw(Array.isArray(body) ? out : out[0], 200, h);
}
