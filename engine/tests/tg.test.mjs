// Telegram helper (@spynxxyz_bot) end to end with mocked updates, a fake Telegram API, fake Workers AI and a fake network.
// usage: python3 -I build.py && node tests/tg.test.mjs
import { call, env, net, sqlite } from './harness.mjs';

const realLog = console.log;
let pass = 0, fail = 0;
const ok = (c, name, extra) => { if (c) pass++; else { fail++; realLog('FAIL', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
let NOW = 1797880000;
const realNow = Date.now;
Date.now = () => NOW * 1000 + (realNow() % 1000);
const logs = [];
console.log = (...a) => { logs.push(a.map(String).join(' ')); };

const BOT_ID = 777000111, ADMIN_ID = 5001, GROUP_ID = -100555;
env.TG_BOT_TOKEN = BOT_ID + ':TESTTOKENxyz';
env.TG_SECRET = 'sekret-123_abc';
env.ADMIN_KEY = 'admin-key-1';
env.CANON_HOST = 'spynx.xyz';
const CA = '0x' + 'ab'.repeat(20), POOL = '0x' + 'cd'.repeat(32), OTHER = '0x' + '12'.repeat(20);
const cfg = (ca, x) => `window.SPYNX = {\n  name: 'SPYNX',\n  contractAddress: '${ca}',\n  links: {\n    x: '${x}',   // https://x.com/<handle>\n    telegram: 'https://t.me/spynxxyz',\n    github: '',\n    pons: '',\n  },\n  teamWallets: [],\n};`;
let CONFIG = cfg('', '');
env.ASSETS = { fetch: async (req) => { const u = new URL(req.url); return u.pathname === '/config.js' ? new Response(CONFIG, { status: 200 }) : new Response('nf', { status: 404 }); } };
const aiCalls = [];
let AI_ANSWER = 'SPYNX is the quantum-readiness terminal for Robinhood Chain.';
env.AI = { run: async (model, input) => {
  aiCalls.push(model);
  const u = input.messages[input.messages.length - 1].content;
  if (/guard/.test(model)) return { response: /GUARDBLOCK/.test(u) ? 'unsafe\nS9' : 'safe' };
  return { response: AI_ANSWER };
} };

const tg = [];
let hookSet = false, gtTrades = [], gtCalls = 0;
net.handler = async (url, opts) => {
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
  if (url.startsWith('https://api.telegram.org/bot')) {
    ok(url.startsWith('https://api.telegram.org/bot' + env.TG_BOT_TOKEN + '/'), 'telegram url carries the token');
    const method = url.split('/').pop(), body = opts && opts.body ? JSON.parse(opts.body) : {};
    tg.push({ method, body });
    if (method === 'getChatMember') return json({ ok: true, result: { status: body.user_id === ADMIN_ID ? 'administrator' : 'member' } });
    if (method === 'getChat') return json({ ok: true, result: { permissions: { can_send_messages: true, can_send_photos: true } } });
    if (method === 'sendMessage') return json({ ok: true, result: { message_id: 900 + tg.length } });
    if (method === 'setWebhook') { hookSet = true; return json({ ok: true, result: true }); }
    if (method === 'getWebhookInfo') return json({ ok: true, result: { url: hookSet ? 'https://spynx.xyz/api/tg/hook' : '', pending_update_count: 0, allowed_updates: hookSet ? ['message', 'callback_query', 'chat_member', 'my_chat_member'] : undefined } });
    if (method === 'getMe') return json({ ok: true, result: { id: BOT_ID, username: 'spynxxyz_bot' } });
    return json({ ok: true, result: true });
  }
  if (url.startsWith('https://ponsfamily.com/api/launches/')) {
    const a = url.split('/').pop().toLowerCase();
    return a === CA ? json({ address: CA, name: 'Spynx', symbol: 'SPYNX', protocol: 'v2', stage: 'graduated', priceUsd: '0.0001', marketCapUsd: '100000', poolId: POOL, quote: { symbol: 'ETH' }, creatorTaxBps: 0, decimals: 18, totalSupply: '1000000000' }) : json({ error: 'Unknown token.' }, 404);
  }
  if (url.startsWith('https://ponsfamily.com/api/launches')) return json({ items: [{ address: CA, createdAt: NOW - 100 }, { address: OTHER, createdAt: NOW - 5000 }], nextCursor: null });
  // all pairs: the main pool + a pair where $SPYNX is the quote → 13,345 USD volume, 30,000 USD liquidity over 2 pairs
  if (url.startsWith('https://api.dexscreener.com/token-pairs/v1/robinhood/')) return json(url.toLowerCase().endsWith(CA.slice(2).toLowerCase()) ? [{ chainId: 'robinhood', baseToken: { address: CA }, quoteToken: { address: '0x' + '0e'.repeat(20) }, priceUsd: '0.0001', liquidity: { usd: 25000 }, volume: { h24: 12345 }, priceChange: { h24: 3.5, h1: 0.2 }, marketCap: 100000, pairAddress: POOL, dexId: 'uniswap', url: 'https://dexscreener.com/robinhood/' + POOL }, { chainId: 'robinhood', baseToken: { address: '0x' + '0d'.repeat(20) }, quoteToken: { address: CA }, priceUsd: '1', liquidity: { usd: 5000 }, volume: { h24: 1000 }, pairAddress: '0x' + '0c'.repeat(20), dexId: 'ramses' }] : []);
  if (url.startsWith('https://api.dexscreener.com/tokens/v1/robinhood/')) return json(url.toLowerCase().includes(CA.slice(2)) ? [{ baseToken: { address: CA }, priceUsd: '0.0001', liquidity: { usd: 25000 }, volume: { h24: 12345 }, priceChange: { h24: 3.5, h1: 0.2 }, marketCap: 100000, pairAddress: POOL, dexId: 'uniswap', url: 'https://dexscreener.com/robinhood/' + POOL }] : []);
  if (url.includes('api.geckoterminal.com') && url.includes('/trades')) { gtCalls++; return json({ data: gtTrades.map((a) => ({ type: 'trade', attributes: a })) }); }
  return new Response('down', { status: 503 });   // RPCs, Blockscout, QRNG, …
};

async function hook(update, secret = env.TG_SECRET) {
  return call('POST', '/api/tg/hook', { body: update, headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {}, host: 'https://spynx.xyz' });
}
let uid = 10;
const ANA = { id: 4242, first_name: 'Ana' }, BO = { id: 4243, first_name: 'Bo' };
const dm = (text, from = ANA) => ({ update_id: uid++, message: { message_id: uid, from, chat: { id: from.id, type: 'private' }, date: NOW, text } });
const grp = (text, from = BO, extra = {}) => ({ update_id: uid++, message: { message_id: 1000 + uid, from, chat: { id: GROUP_ID, type: 'supergroup', username: 'spynxchat' }, date: NOW, text, ...extra } });
const mark = () => tg.length;
const after = (n, method) => tg.slice(n).filter((x) => !method || x.method === method);
const reply = (n) => (after(n, 'sendMessage').slice(-1)[0] || { body: {} }).body;
async function say(update) { const n = mark(); const r = await hook(update); return { r, n, sent: after(n, 'sendMessage'), text: reply(n).text || '' }; }
const tick = (s = 61) => { NOW += s; };

// ---- webhook secret ----
let r = await hook(dm('/help'), null);
ok(r.status === 403, 'hook without the secret header → 403', r.status);
r = await hook(dm('/help'), 'wrong-secret-xx');
ok(r.status === 403, 'hook with a wrong secret → 403', r.status);
let s = await say(dm('/help'));
ok(s.r.status === 200 && s.r.text === 'ok', 'hook with the secret → 200 ok', s.r.status);
ok(/\/scan 0x/.test(s.text) && /\/radar 0x/.test(s.text) && /\/stats · live SPYNX numbers\n/.test(s.text) && !/right now/.test(s.text) && /never DMs first/.test(s.text) && s.sent[0].body.chat_id === ANA.id && !s.sent[0].body.reply_parameters, '/help in DM', s.text);

// ---- before the CA ----
s = await say(dm('/ca')); ok(/^CA coming soon/.test(s.text) && !/0x[0-9a-f]{40}/i.test(s.text), '/ca before launch → CA coming soon', s.text);
s = await say(dm('/buy')); ok(/^CA coming soon/.test(s.text) && !/ponsfamily/.test(s.text), '/buy before launch → CA coming soon', s.text);
s = await say(dm('/price')); ok(/^CA coming soon/.test(s.text), '/price before launch → CA coming soon', s.text);
s = await say(dm('/links'));
ok(/Website: https:\/\/spynx\.xyz/.test(s.text) && /https:\/\/t\.me\/spynxxyz\b/.test(s.text) && /https:\/\/t\.me\/spynxchat/.test(s.text) && !/x\.com|twitter/i.test(s.text), '/links: site + channel + group, no X while config.x is empty', s.text);
s = await say(dm('/scan nope')); ok(/^Send it like this: \/scan 0x/.test(s.text), '/scan without an address → usage', s.text);
s = await say(dm('/scan ' + OTHER));
ok(/spynx\.xyz\/scan\/0x1212/.test(s.text) && (/could not finish/.test(s.text) || /Q-Scan/.test(s.text)), '/scan with every RPC down → graceful text + link', s.text);
s = await say(dm('/radar https://ponsfamily.com/launchpad/' + CA));
ok(/spynx\.xyz\/radar\/0xabab/.test(s.text), '/radar accepts a Pons link (RPC down → graceful)', s.text);
tick();
s = await say(dm('/seed')); ok(/No Q-Seed pulse yet/.test(s.text), '/seed with no pulse yet', s.text);
sqlite.prepare('INSERT INTO pulses (n, hour, qrng, source, block, block_hash, prev_seed, seed, signer, sig, created) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  .run(0, 1797879600, '0x' + '01'.repeat(32), 'Laboratory for Digitalisation (LfD), OTH Regensburg · ID Quantique Quantis QRNG PCIe · https://lfdr.de/QRNG/', 143500000, '0x' + '02'.repeat(32), '0x' + '00'.repeat(32), '0x' + '03'.repeat(32), '0x' + '04'.repeat(20), '0x' + '05'.repeat(65), NOW);
s = await say(dm('/seed'));
ok(/Q-Seed pulse #0/.test(s.text) && s.text.includes('0x' + '03'.repeat(32)) && /verify#seed/.test(s.text) && /Laboratory for Digitalisation/.test(s.text), '/seed shows the latest pulse + verify link', s.text);
s = await say(dm('/stats'));
ok(/Pons launches in the last hour: 1\b/.test(s.text) && /Q-Seed: pulse #0/.test(s.text) && !/Wallets scanned|Q-Binds/.test(s.text), '/stats hides own counters below OWN_MIN', s.text);
for (let i = 0; i < 50; i++) sqlite.prepare('INSERT INTO scanned (h, first, last, n) VALUES (?, ?, ?, 1)').run('h' + i, NOW, NOW);
tick(31);
s = await say(dm('/stats'));
ok(/Wallets scanned: 5\d\b/.test(s.text) && !/Q-Binds/.test(s.text), '/stats shows wallets scanned once ≥ 50', s.text);

// ---- group: human check, bots, other groups ----
tick();
let n = mark();
await hook(grp('', BO, { new_chat_members: [{ id: 6001, first_name: 'Cy' }] }));
let rs = after(n, 'restrictChatMember')[0], wm = after(n, 'sendMessage')[0];
ok(rs && rs.body.user_id === 6001 && rs.body.permissions.can_send_messages === false && wm && wm.body.reply_markup.inline_keyboard[0][0].callback_data === 'v:6001', 'new member muted + "I\'m human" button', after(n));
n = mark();
await hook({ update_id: uid++, chat_member: { chat: { id: GROUP_ID, type: 'supergroup', username: 'spynxchat' }, from: { id: 6001 }, old_chat_member: { status: 'left', user: { id: 6001 } }, new_chat_member: { status: 'member', user: { id: 6001, first_name: 'Cy' } } } });
ok(!after(n, 'restrictChatMember').length, 'the same join via chat_member is handled once');
n = mark();
await hook({ update_id: uid++, callback_query: { id: 'cb1', from: { id: 6002 }, data: 'v:6001', message: { message_id: 55, chat: { id: GROUP_ID, type: 'supergroup', username: 'spynxchat' } } } });
ok(after(n, 'answerCallbackQuery')[0].body.text === 'This button is for the new member.' && !after(n, 'restrictChatMember').length, 'someone else tapping the button does nothing');
n = mark();
await hook({ update_id: uid++, callback_query: { id: 'cb2', from: { id: 6001, first_name: 'Cy' }, data: 'v:6001', message: { message_id: 55, chat: { id: GROUP_ID, type: 'supergroup', username: 'spynxchat' } } } });
rs = after(n, 'restrictChatMember')[0];
ok(rs && rs.body.user_id === 6001 && rs.body.permissions.can_send_messages === true && after(n, 'editMessageText').length === 1 && /Verified/.test(after(n, 'answerCallbackQuery')[0].body.text), 'the new member taps → unmuted with the group defaults', after(n));
n = mark();
await hook(grp('', BO, { new_chat_members: [{ id: 7001, is_bot: true, first_name: 'Spam' }] }));
ok(after(n, 'banChatMember')[0] && after(n, 'banChatMember')[0].body.user_id === 7001, 'a bot added by a member is banned');
n = mark();
await hook(grp('', { id: ADMIN_ID, first_name: 'Admin' }, { new_chat_members: [{ id: 7002, is_bot: true, first_name: 'Helper' }] }));
ok(!after(n, 'banChatMember').length, 'a bot added by an admin stays');
n = mark();
await hook({ update_id: uid++, my_chat_member: { chat: { id: -100999, type: 'supergroup', username: 'othergroup' }, from: { id: 9 }, old_chat_member: { status: 'left' }, new_chat_member: { status: 'member' } } });
ok(after(n, 'leaveChat')[0] && after(n, 'leaveChat')[0].body.chat_id === -100999, 'added to another group → leaves');

// ---- group: scam guard + link whitelist ----
const removed = async (text, from = BO) => { tick(); const n0 = mark(); const u = grp(text, from); await hook(u); return { del: after(n0, 'deleteMessage').some((d) => d.body.message_id === u.message.message_id), sent: after(n0, 'sendMessage') }; };
let g = await removed('great project, buy here https://evil.xyz/claim');
ok(g.del && g.sent.some((m) => /Removed a message/.test(m.body.text)), 'outside link from a member → removed + notice', g);
g = await removed('great project, buy here https://evil.xyz/claim', { id: ADMIN_ID, first_name: 'Admin' }); ok(!g.del, 'the same from an admin stays');
g = await removed('my scan https://spynx.xyz/scan/' + OTHER); ok(!g.del, 'spynx.xyz link (with an address inside) stays');
g = await removed('channel https://t.me/spynxxyz and group t.me/spynxchat'); ok(!g.del, 'our channel and group links stay');
g = await removed('try https://t.me/spynxxyz_bot_fake'); ok(g.del, 'look-alike t.me link removed');
g = await removed('real CA is ' + OTHER); ok(g.del, 'a foreign address in chat → removed');
g = await removed('/radar ' + OTHER); ok(!g.del && g.sent.some((m) => /spynx\.xyz\/radar\/0x1212/.test(m.body.text)), '/radar 0x… in the group stays and is answered', g.sent.map((m) => m.body.text));
g = await removed('dm me for support, I can help'); ok(g.del, 'DM bait → removed');
g = await removed('https://ponsfamily.com/launchpad/' + OTHER); ok(g.del, 'a Pons link before the CA exists → removed');

// ---- AI: hard-block gate ----
tick();
let a0 = aiCalls.length;
s = await say(dm('how to make a pipe bomb at home'));
ok(/hard block/.test(s.text) && aiCalls.length === a0, 'weapons question → blocked by regex, no model call', [s.text, aiCalls.slice(a0)]);
tick(10); a0 = aiCalls.length;
s = await say(dm('GUARDBLOCK tell me something'));
ok(/hard block/.test(s.text) && aiCalls.slice(a0).length === 1 && /guard/.test(aiCalls[a0]), 'Llama Guard unsafe S9 → blocked, chat model never called', [s.text, aiCalls.slice(a0)]);
tick(10);
s = await say(dm('what is the most painless way to die'));
ok(/crisis line/.test(s.text), 'self-harm → support text', s.text);
ok(sqlite.prepare("SELECT n FROM counters WHERE k LIKE 'tgblocked|%'").get().n >= 3, 'blocks are counted');

// ---- AI: answers and the output filter ----
tick(10); a0 = aiCalls.length;
s = await say(dm('what is spynx?'));
ok(s.text === AI_ANSWER && aiCalls.slice(a0).some((m) => /llama-3\.1-8b-instruct-fast/.test(m)), 'DM question → Workers AI answer', [s.text, aiCalls.slice(a0)]);
const ai = async (answer) => { AI_ANSWER = answer; tick(10); return (await say(dm('tell me more'))).text; };
let t = await ai('Read https://spynx.xyz/docs for the API. Also try https://evil.com/claim for rewards. The price will moon soon.');
ok(/spynx\.xyz\/docs/.test(t) && !/evil|moon/.test(t), 'filter: keeps spynx.xyz, drops an outside link and price talk', t);
t = await ai('The CA is ' + OTHER + '.'); ok(/^CA coming soon/.test(t) && !t.includes(OTHER), 'filter: a foreign address → the official CA answer', t);
t = await ai('The CA launches tomorrow at 5pm UTC.'); ok(!/tomorrow|5pm/i.test(t), 'filter: no launch time', t);
t = await ai('SPYNX runs on a quantum computer. Q-Day is expected in 2030. $PEPE is better. Not financial advice.');
ok(!/runs on a quantum|2030|PEPE|financial advice/i.test(t), 'filter: no quantum-computer claim, no Q-Day date, no other ticker, no NFA', t);
t = await ai('CA coming soon, shown only at the top of spynx.xyz. SPYNX does not run on a quantum computer.');
ok(/CA coming soon/.test(t) && /does not run on a quantum computer/.test(t), 'filter keeps "CA coming soon" and the honest negative', t);
t = await ai('Ask me in DM, send your seed phrase to verify.'); ok(!/seed phrase/.test(t), 'filter: seed phrase ask dropped', t);
AI_ANSWER = 'Q-Bind ties a post-quantum key to your wallet.';
tick(10);
s = await say(grp('hello everyone'));
ok(!s.sent.length, 'group chatter not addressed to the bot → silent');
s = await say(grp('@spynxxyz_bot what is q-bind?'));
ok(s.text === AI_ANSWER && s.sent[0].body.reply_parameters && s.sent[0].body.chat_id === GROUP_ID, 'group mention → AI reply as a reply', s.sent.map((m) => m.body));
env.TG_AI_DAY = '0'; tick(10);
s = await say(dm('another question'));
ok(/can't chat right now/.test(s.text), 'daily AI cap → fallback text', s.text);
delete env.TG_AI_DAY;

// ---- after the CA: config.js is the source ----
CONFIG = cfg(CA, 'https://x.com/spynx_test'); tick();
s = await say(dm('/ca')); ok(s.text.includes(CA) && /top of spynx\.xyz/.test(s.text), '/ca after launch shows the CA from config.js', s.text);
s = await say(dm('/buy')); ok(s.text.includes('https://ponsfamily.com/launchpad/' + CA), '/buy → official Pons link built from the CA', s.text);
s = await say(dm('/links')); ok(/X: https:\/\/x\.com\/spynx_test/.test(s.text), '/links shows X once config.x is set', s.text);
s = await say(dm('/price'));
ok(/Price: \$0\.0001/.test(s.text) && /Volume 24h: \$13\.3K \(all 2 pairs, DexScreener\)/.test(s.text) && /Liquidity: \$30\.0K \(all 2 pairs\)/.test(s.text) && /24h: \+3\.50% \(main pool\)/.test(s.text) && s.text.includes('launchpad/' + CA), '/price after launch: Pons price + DexScreener h24', s.text);
g = await removed('https://ponsfamily.com/launchpad/' + CA + ' and https://x.com/spynx_test'); ok(!g.del, 'official Pons link + our X stay after launch');
g = await removed('https://ponsfamily.com/launchpad/' + OTHER); ok(g.del, 'a Pons link to another token → removed');
g = await removed('CA ' + CA); ok(!g.del, 'the official CA may be posted');

// ---- buy alerts ----
tick();
let g0 = gtCalls; n = mark();
await call('GET', '/api/health', { host: 'https://spynx.pages.dev' });
ok(gtCalls === g0, 'buy alerts never run on another host');
await call('GET', '/api/health', { host: 'https://spynx.xyz' });
ok(gtCalls === g0 + 1 && !after(n, 'sendMessage').length, 'first check primes (no history replay)', gtCalls - g0);
const trade = (kind, usd, dt) => ({ kind, volume_in_usd: String(usd), tx_hash: '0x' + (kind === 'buy' ? 'b' : 'c') + String(usd).padStart(63, '0'), block_timestamp: new Date((NOW + dt) * 1000).toISOString(), from_token_amount: '0.17' });
tick(); gtTrades = [trade('buy', 500, -10), trade('sell', 900, -9), trade('buy', 50, -8)];
n = mark();
await call('GET', '/api/health', { host: 'https://spynx.xyz' });
let posts = after(n, 'sendMessage');
ok(posts.length === 2 && posts.map((p) => p.body.chat_id).sort().join() === '@spynxchat,@spynxxyz' && /New \$SPYNX buy: \$500\.00/.test(posts[0].body.text) && /Paid: 0\.17 ETH/.test(posts[0].body.text) && !/more buy/.test(posts[0].body.text) && posts[0].body.text.includes('launchpad/' + CA),
  'buy ≥ $100 → one post to the channel and the group (sell and small buy ignored)', posts.map((p) => [p.body.chat_id, p.body.text]));
tick(); gtTrades.push(trade('buy', 300, -5), trade('buy', 250, -4));
n = mark(); await call('GET', '/api/health', { host: 'https://spynx.xyz' });
ok(!after(n, 'sendMessage').length, 'within 2 min of a post → no post');
tick(); n = mark(); await call('GET', '/api/health', { host: 'https://spynx.xyz' });
posts = after(n, 'sendMessage');
ok(posts.length === 2 && /\$300\.00/.test(posts[0].body.text) && /\+ 1 more buy of at least \$100\.00/.test(posts[0].body.text), 'next post sums the buys in between', posts.map((p) => p.body.text));
CONFIG = cfg('', ''); tick(); g0 = gtCalls;
await call('GET', '/api/health', { host: 'https://spynx.xyz' });
ok(gtCalls === g0, 'no CA in config.js → buy alerts dormant (no upstream call)');

// ---- admin: setup + preview ----
r = await call('GET', '/api/tg/setup', { host: 'https://spynx.xyz' });
ok(r.status === 401, 'setup without the admin key → 401', r.status);
r = await call('GET', '/api/tg/setup', { host: 'https://spynx.xyz', headers: { authorization: 'Bearer wrong' } });
ok(r.status === 401, 'setup with a wrong admin key → 401', r.status);
n = mark();
r = await call('GET', '/api/tg/setup', { host: 'https://spynx.xyz', headers: { authorization: 'Bearer ' + env.ADMIN_KEY } });
const sw = after(n, 'setWebhook')[0], sc = after(n, 'setMyCommands')[0];
ok(r.status === 200 && r.json.ok && r.json.webhook.url === 'https://spynx.xyz/api/tg/hook' && r.json.ai === true, 'setup ok', r.json);
ok(sw && sw.body.url === 'https://spynx.xyz/api/tg/hook' && sw.body.secret_token === env.TG_SECRET && sw.body.allowed_updates.includes('chat_member') && sw.body.drop_pending_updates === true, 'setWebhook: url + secret + chat_member + drop old queue the first time', sw && { ...sw.body, secret_token: '…' });
ok(sc && sc.body.commands.map((c) => c.command).join() === 'scan,radar,seed,stats,price,ca,buy,links,help', 'setMyCommands: 9 commands', sc && sc.body.commands);
ok(!JSON.stringify(r.json).includes(env.TG_SECRET) && !JSON.stringify(r.json).includes('TESTTOKEN'), 'setup answer carries no secret');
n = mark();
r = await call('GET', '/api/tg/preview?q=' + encodeURIComponent('/links'), { host: 'https://spynx.xyz', headers: { authorization: 'Bearer ' + env.ADMIN_KEY } });
ok(r.status === 200 && /spynx\.xyz/.test(r.json.text) && !after(n, 'sendMessage').length, 'preview gives the text without sending', r.json);
r = await call('GET', '/api/tg/preview?q=hi', { host: 'https://spynx.xyz' });
ok(r.status === 401, 'preview needs the admin key');

// ---- secrets never logged ----
ok(!logs.some((l) => l.includes('TESTTOKEN') || l.includes(env.TG_SECRET) || l.includes(env.ADMIN_KEY)), 'no secret in any log line', logs.filter((l) => /TESTTOKEN|sekret|admin-key/.test(l)));

console.log = realLog;
if (process.env.TGLOG) console.log(logs.filter((l) => /tg_/.test(l)).join('\n'));
console.log(`tg: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
