# SPYNX engine API — contract v1

Base URL: `https://spynx.pages.dev` now, `https://spynx.xyz` once the domain exists (same paths).
Everything is JSON (UTF-8), CORS `*`, no key, no cookies. Data is read live from public sources; nothing here is sample data.
Chain: Robinhood Chain, chainId **4663** (`0x1237`). Other chains scanned: Ethereum 1, Arbitrum One 42161, Base 8453.

Engine source: `engine/` (`src/*.js`, `kit/*.js`). Browser kit (copy as-is): `kit/noble.js`, `kit/recover.js`,
`kit/verify.js`, `kit/pq.js` (+ `*.LICENSE.txt`). The engine runs the very same kit files.

---------------------------------------------------------------------------------------------------------------------------------

## 0. Common rules

### Signed receipt on every JSON response
Every JSON response (errors too) ends with a last key `"receipt"`:

```json
"receipt": {
  "signer": "0x…engine signer…",
  "message": "{\"at\":1797881451,\"body\":\"0x<keccak256>\",\"issuer\":\"spynx.xyz\",\"path\":\"/api/chain\",\"v\":1}",
  "signature": "0x<65 bytes r‖s‖v>"
}
```
- `message` = canonical JSON (keys A–Z at every level, no spaces) of `{ at, body, issuer:"spynx.xyz", path, v:1 }`.
  `at` = unix seconds when signed; `path` = path + query string of the request (MCP: `mcp:<tool>`).
- `body` = keccak256 of the exact UTF-8 bytes of the response **without** the receipt:
  - raw text: `raw.slice(0, raw.lastIndexOf(',"receipt":')) + '}'`
  - in JS: `const { receipt, ...data } = await res.json(); keccak256(utf8(JSON.stringify(data)))` (the engine writes the body with `JSON.stringify`, so this round-trips exactly).
- `signature` = EIP-191 `personal_sign` of `message` by the engine signer. Published signer: `GET /api/health` → `signer` (also header `x-spynx-signer`).
- Check it with `SpynxVerify.receipt(rawText, signer)` (kit/verify.js) or any EVM library: `ethers.verifyMessage(receipt.message, receipt.signature) === signer`.
- Current signer (from 22 Dec 2026): **`0x1a3b0f854322bb53cb6ccf8c30df7266290a6fca`** (always confirm with `/api/health`).
- Cached responses keep the receipt of the moment they were made (`at` is older; still valid).

### Errors
`{"error": {"message": "…plain English…", "code": "…", "retryAfter"?: n}, "receipt": {…}}` with HTTP status:
`400 bad_request | bad_address | bad_checksum | bad_chain | bad_message | bad_wallet_sig | pq_hash_mismatch | bad_pq_sig | bad_block | old_block | stale_issued | wallet_mismatch`,
`404 not_found | not_a_token`, `405 method_not_allowed`, `413 too_long`, `422 cannot_recover`, `429 rate_limited` (header `retry-after` seconds + `error.retryAfter`; also `too_many` on Q-Bind),
`502 upstream` (a public source did not answer), `503 unavailable`, `500 server_error`.
Addresses: `0x` + 40 hex; all-lowercase or all-uppercase is fine, mixed case must be a valid EIP-55 checksum (`bad_checksum` otherwise).

### Rate limits (per IP, per minute)
scan 20 · token 30 · recover 60 · exposure 60 · feed 120 · seed 120 · registry/bind lookups 120 · chain 240 · health/stats 300 · bind POST 10 · pick 30 · MCP 60 (tool calls also count against scan/token).
### Caching
`/api/chain` 3 s · `/api/feed` 10 s (Pons read ≤ 15 s old) · `/api/token` 15–20 s · `/api/scan` 30–60 s · `/api/recover` 5 min · `/api/seed/<n>` 5 min. Responses carry `cache-control`.
**Partial answers** (`partial: true`: some upstream read failed, `errors` says which) are never cached (`cache-control: no-store`, kept ≤ 3 s in the isolate), so the same URL can simply be retried.
### Many reads (holders, token lists, exposure)
Token balances and token metadata go through **Multicall3** (`0xcA11bde05977b3631167028862bE2a173976CA11` on Robinhood Chain): one RPC request per ≤ 100 calls, retried with backoff, plain chunked batches (≤ 20 calls, ≤ 3 in flight, rotated over the RPCs) as fallback. Contract code for exposure is read for all addresses in one `eth_call`; nonces go in chunked batches. Public RPCs rate-limit Cloudflare's shared IPs by call count, which is why one 50-call batch failed before 22 Dec. Measured on the preview with real data (22 Dec): `holders=50` 11/11 OK (0.5–1.4 s, 4–10 subrequests, fresh exposure reads included), `holders=60` 2/2, `tokens=25` 5/5 (1.6–1.9 s whole scan), `tokens=60` 1/1 (58 held, none unread).
Anything that still cannot be read is **never dropped silently**: it is listed (`holdersUnread`, `tokens.unread`, `exposure.unread`), `partial` is `true` and `errors` has a plain-English line.
### Numbers
USD values are numbers (2 decimals for totals). Token/ETH amounts are decimal **strings** (`"7.825486009518376341"`) with the raw integer next to them where useful. Times are unix seconds unless named `…hour`/`issued` (ISO-8601 UTC).

### Blockscout and the browser (important for SITE)
Blockscout v2 (robinhoodchain / eth / arbitrum / base `*.blockscout.com`) answers the engine (Cloudflare Worker) with a **403 bot challenge** (tested 22 Dec 2026). The engine does not try to get around it.
Everything that needs an indexer therefore has a **browser fallback**: the browser reads Blockscout (it passes there) and hands the *list* to the engine, and the engine re-reads every number on-chain itself:

| Need | Browser call (Blockscout v2) | Then call the engine with |
|---|---|---|
| Robinhood token balances of an address | `GET https://robinhoodchain.blockscout.com/api/v2/addresses/<a>/token-balances` → token addresses | `/api/scan?address=<a>&tokens=<ca1,ca2,…>` (≤ 60) |
| A tx the address signed (Arbitrum / Base, or anything the engine missed) | `GET https://<chain>.blockscout.com/api/v2/addresses/<a>/transactions?filter=from` → `items[0].hash` | `/api/scan?address=<a>&tx=<hash>&txChain=<id>` or `/api/recover?chain=<id>&tx=<hash>` |
| Token holders | `GET https://robinhoodchain.blockscout.com/api/v2/tokens/<ca>/holders` → `items[].address.hash` | `/api/token?ca=<ca>&holders=<a1,a2,…>` (≤ 60, balances re-read on-chain; 50–60 is fine) |
| Exposure of any list | — | `/api/exposure?addresses=<a1,…>` (≤ 60) |

Without those lists the engine still answers: tokens fall back to an on-chain check of the 40 largest Pons tokens (`tokens.source = "rpc:pons-top40"`, `complete: false`); holders are `null` with flag `holders_unread`; the first tx on Robinhood Chain is found by an archive search (no Blockscout needed), on Ethereum through Routescan, on Base by archive search when no other chain had a tx.

---------------------------------------------------------------------------------------------------------------------------------

## 1. `GET /api/health`
```json
{ "ok": true, "name": "SPYNX engine", "version": "1.0.0", "issuer": "spynx.xyz", "chainId": 4663,
  "signer": "0x1a3b…6fca", "time": 1797881533, "db": "ok", "receipts": "…", "receipt": {…} }
```
`?deep=1` (4/min) adds `upstreams: { "<name>": { ok, status, ms } }` for every public source (RPCs, Blockscout ×4, Pons, DexScreener, Routescan, Coinbase, Kraken, QRNG).
`?deep=batch` (4/min) adds `batches: { "<rpc host>": { status, size, answered, error, ms } }`: how each Robinhood Chain RPC treats a JSON-RPC batch right now (22 Dec from Cloudflare: daybreak 20/20, drpc 3/3, publicnode often `429 Rate limit exceeded`, official RPC `429` for batches).
`GET /api/receipts/signer` → `{ address, scheme: "EIP-191 personal_sign", issuer }`.

## 2. `GET /api/chain` — ticker strip
```json
{ "chainId": 4663, "block": 143560948, "blockHash": "0xc572…6539", "blockTime": 1797881447, "ageSec": 4,
  "gasGwei": 0.02, "baseFeeGwei": 0.02, "txCount": 4, "ethUsd": 2950.12, "ethUsdSource": "coinbase",
  "explorer": "https://robinhoodchain.blockscout.com/block/143560948", "ts": 1797881451 }
```
`ethUsdSource`: `coinbase` → `kraken` → `coingecko` → `pons` (Pons `quoteUsd`), cached 60 s. `ethUsd` may be `null` if all fail.

## 3. `GET /api/scan?address=0x…[&tokens=ca,…][&tx=0x…&txChain=4663]` — Q-Scan
```jsonc
{
  "address": "0x15d2…aca1", "checksum": "0x15D2…aCa1",
  "status": "EXPOSED",                 // EXPOSED (EOA/7702 with nonce > 0 on any chain) | CONTRACT | SEALED
  "grade": "D", "score": 55,           // A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 45, E ≥ 30, F < 30
  "reasons": ["It has sent transactions on Robinhood Chain (295 txs) and Ethereum (1 tx). Every signed transaction publishes the public key.", "…"],
  "exposed": true, "exposedOn": [4663, 1], "kind": "eoa",        // eoa | contract | delegated-7702 | mixed
  "valueUsd": 23086.1,                 // native ETH on the 4 chains + priced Robinhood tokens
  "valueAtRiskUsd": 23086.1,           // = valueUsd if EXPOSED (one key controls the address on every EVM chain), 0 if SEALED, null if CONTRACT
  "firstTx": { "chainId": 4663, "hash": "0x…", "block": 32148607, "time": 1786299814, "url": "…", "nonce": 0 },   // earliest found, any chain, or null
  "publicKey": {                       // null when no signed tx was found/recoverable
    "publicKey": "0x04…(65 bytes)", "publicKeyCompressed": "0x02…", "x": "0x…", "y": "0x…",
    "pubkeyKeccak": "0x…(32 bytes)",   // keccak256(publicKey[1:]); its last 20 bytes are the address
    "derivedAddress": "0x15d2…aca1", "from": "0x15d2…aca1", "match": true, "proof": "keccak256(publicKey[1:])[12:] == address",
    "tx": { "chainId": 4663, "hash": "0x…", "block": 32148607, "type": 2, "signingHash": "0x…", "recoveryBit": 0,
            "txHashComputed": "0x…", "txHashMatch": true, "url": "…" },
    "recoveredBy": "engine (kit/recover.js)"
  },
  "chains": [ {                        // always 4, in this order: 4663, 1, 42161, 8453
    "chainId": 4663, "name": "Robinhood Chain", "explorer": "https://robinhoodchain.blockscout.com/address/0x…", "ok": true,
    "nonce": 295, "balance": "7.825486009518376341", "balanceWei": "7825486009518376341", "balanceUsd": 23085.3,
    "kind": "eoa", "delegate": null,  // delegate = 7702 target when kind is delegated-7702
    "exposed": true, "firstTx": {…}|null, "sampleTx": {…}|null,
    "txLookup": "rpc-archive-search"  // blockscout | routescan | rpc-archive-search | blockscout+archive | blockscout-empty | browser (= find it in the browser) | null (not exposed) | unavailable (RPC failed)
  } ],
  "tokens": { "chainId": 4663, "source": "rpc:pons-top40", "complete": false, "count": 1, "unread": [],   // unread = token CAs whose balance could not be read now (then complete: false, partial: true, errors has a line)
              "items": [ { "address": "0x…", "symbol": "PONS", "name": "Pons", "decimals": 18, "raw": "…", "balance": "123.4",
                           "priceUsd": 0.1388, "priceSource": "pons", "valueUsd": 17.13 } ] },   // priceSource: pons | dexscreener (≥ $1k liquidity) | blockscout | null
  "ethUsd": 2950.12, "ethUsdSource": "coinbase",
  "partial": false, "errors": [], "notes": ["…"], "subrequests": 23,
  "ms": 2033, "timing": { "ethUsd": 0, "rpc4663": 184, "rpc1": 1312, "rpc42161": 177, "rpc8453": 547, "tokens": 186, "txLookup": 721 },   // engine time, for "scanned in 2.0 s"
  "ts": 1797881455
}
```
- `exposed` per chain = kind `eoa`/`delegated-7702` **and** nonce > 0. A contract's nonce counts deployments, not signatures.
- With `tokens=…` (from Blockscout in the browser, ≤ 60) `tokens.source = "caller-list, balances read on-chain"`; all of them are read (one Multicall3 request), `complete: true` unless some are in `tokens.unread`.
- With `tx=…` the engine tries that tx first for the public key (it must be sent by `address`; otherwise a note says who sent it).
- Grades in plain words: EXPOSED starts at 55 and loses 2/7/14/22/30 points for ≥ $1 / $100 / $1k / $10k / $100k at risk, −5 for 7702; SEALED = 100; CONTRACT = 80 (no key of its own; the controllers' keys matter).
- Speed (measured on the deployed engine, 22 Dec): 1.5–2.5 s for a fresh address incl. the Robinhood archive search; slow public RPCs are raced against the next one after 0.9 s. Repeat scans are cached (60 s per isolate, 30 s edge), and first transactions are kept in D1, so they come back as `txLookup: "cache"`. Show a progress state anyway; allow up to ~10 s.

## 4. `GET /api/recover?chain=4663&tx=0x…` — public key from any signed tx
Same object as `scan.publicKey` plus `chainId`, `ts`. `422 cannot_recover` for chain-internal tx types (e.g. Arbitrum 0x6a, OP 0x7e).
Browser equivalent, no engine needed: `SpynxRecover.fromRpcTx(await SpynxRecover.fetchTx(rpcUrl, hash))`.

## 5. `GET /api/exposure?addresses=0x…,0x…` (≤ 60) — Robinhood Chain
`{ "chainId": 4663, "items": [ { "address", "kind", "nonce", "exposed" } ], "exposed": 12, "unread": [], "partial": false, "errors": [], "ts" }` (an address that could not be read has `kind`/`nonce`/`exposed` `null` and `error: true`, and is listed in `unread`).

## 6. `GET /api/token?ca=0x…[&holders=0x…,…]` — Token Radar
```jsonc
{
  "ca": "0x07eb…90d2", "chainId": 4663, "name": "Bundle Cat", "symbol": "BUN", "decimals": 18, "totalSupply": "1000000000",
  "artwork": "https://ipfs.io/ipfs/…", "holdersCount": null,
  "pons": {                            // Pons truth panel, verbatim from https://ponsfamily.com/api/launches/<ca>, read live
    "isPons": true, "url": "https://ponsfamily.com/launchpad/0x…", "protocol": "v2", "stage": "graduated",   // stage: curve | graduated (as Pons says)
    "quote": { "symbol": "ETH", "address": "0x0000…0000", "isNative": true, "decimals": 18 },
    "feeRecipient": { "type": "creator", "address": "0x…", "distributor": null },                         // type as Pons says ("creator", …) or "none"
    "fees": { …Pons fees object as-is… }, "creatorTaxBps": 0, "deployer": "0x…", "buyback": { "enabled": false, "lockedPct": null },
    "socials": { "twitter": "…", "telegram": "…", "website": "…", "discord": null, "farcaster": null },
    "createdAt": 1788363425, "graduatedAt": 1788363425, "launchedBlock": 52687031, "factory": "0x…", "curve": "0x…", "pool": null, "poolId": "0x…",
    "progress": null, "raisedQuote": 0, "thresholdQuote": 4.2, "whitelisted": true, "readAt": 1797881500, "source": "https://ponsfamily.com/api/launches/0x…"
  },                                   // not a Pons token: { "isPons": false, "url": null, "note": "…" } (isPons null = Pons unreadable now)
  "market": { "priceUsd": 0.0129, "mcapUsd": 12935793,
              // TOKEN TOTALS over all the token's Robinhood Chain pairs (DexScreener /token-pairs: every pair where the token is base or
              // quote, each pair once; buys/sells swapped on pairs where it is the quote). volScope: "all pairs" (pairs = how many),
              // "all pools" (GeckoTerminal token total, fallback; pairs null) or "main pool" (only the most liquid pair read so far)
              "vol24hUsd": 6193621, "volScope": "all pairs", "pairs": 22,   // null when missing or > 50× mcap
              "liquidityUsd": 3808490, "liqUsd": 3808490, "txns24h": { "buys": 15479, "sells": 15524 },
              // price change (and DexScreener's price when Pons has none): the main pool = the most liquid pair, labelled
              "change1hPct": -0.64, "change24hPct": -8.62,
              "mainPool": { "name": "uniswap …26ba", "pair": "0x10cc…26ba", "dex": "uniswap", "liquidityUsd": 1493667, "vol24hUsd": 195511, "txns24h": { "buys": 840, "sells": 763 }, "url": "https://dexscreener.com/…" },
              "trades": 102794, "ageSec": 12, "pair": "0x…", "dex": "uniswap", "dexUrl": "https://dexscreener.com/…",   // pair/dex/dexUrl = the main pool; ageSec = age of the volume numbers
              "chart": "https://www.geckoterminal.com/robinhood/tokens/0x…",
              "sources": { "price": "pons", "mcap": "pons", "vol24h": "dexscreener", "liquidity": "dexscreener", "change": "dexscreener main pool", "scope": "dexscreener h24 · 22 pairs" } },
  "holders": [ { "rank": 1, "address": "0x…", "balance": "123.4", "pct": 12.3456, "labels": ["pool"], "name": null,
                 "kind": "contract", "nonce": 1, "status": "CONTRACT", "url": "…" } ],     // null when not read (no list given and Blockscout blocked, or no given balance readable: see errors); [] when none of the given addresses holds it; ≤ 50 rows, largest first
  // labels: burn | token-contract | pons-curve | pool | locker | deployer | fee-recipient | contract | 7702-delegated
  // pool also = the Uniswap v4 PoolManager 0x8366…0951 (holds every v4 pool's tokens; Pons V2 launches have a poolId, not a pool address);
  // locker = PonsV2LaunchLocker 0x2674…4952, RobinhoodLocker 0xd0f7…c32f, RobshooterLiquidityLocker 0xa147…4631 (names as Blockscout shows them)
  // status: EXPOSED | SEALED | CONTRACT | BURN | null
  "holdersSource": "caller-list, balances re-read on-chain",   // or "blockscout" or null
  "holdersUnread": [],                 // given addresses whose balance could not be read right now (then partial: true + an errors line + flag holders_partial)
  "metrics": { "exposedPct": 41.2, "exposedPctOfListed": 63.1, "listedPct": 65.3, "top10Pct": 58.2, "top10PctExPools": 22.4, "poolsAndLockersPct": 30.1, "deployerPct": 0 },
  // exposedPct = % of total supply held by listed holders whose key is exposed; top10PctExPools skips pool/locker/curve/burn/token-contract
  "flags": [ { "code": "creator_tax", "level": "warn", "text": "Creator tax of 2.5% on trades (read live from Pons)." } ],
  // codes: not_pons, pons_unread, creator_tax, bonding_curve, buyback, deployer_share (≥5%), concentration (top10ExPools ≥50%), thin_liquidity (<$5k), exposed_supply (≥50%), holders_unread, holders_partial
  "explorer": "https://robinhoodchain.blockscout.com/token/0x…", "buy": "https://ponsfamily.com/launchpad/0x…",   // buy = null if not Pons
  "partial": false, "errors": [], "notes": [], "subrequests": 7,
  "ms": 748, "timing": { "rpc": 196, "holderBalances": 226, "dexscreener": 230, "pons": 271, "exposure": 467 }, "ts": 1797881500
}
```
`404 not_a_token` when there is no contract at `ca` (or it has no `totalSupply()` and Pons does not know it).
`pons.isPons` is `false` only when Pons itself answers "Unknown token."; if Pons cannot be read, `isPons` is `null`, `errors` says why, and the flag is `pons_unread` (never a false "not on Pons").
`market.pair` is the main pool's DexScreener pair id (null when the data came from GeckoTerminal) (Uniswap v4 pools are 32-byte ids, not addresses).
Any single-pool number is labelled: `market.mainPool` (`name` = "<dex> …<last4>") holds the main pool's own volume, liquidity and buys/sells next to the token totals; the Radar shows them as "main pool (uniswap …26ba)".

## 7. `GET /api/feed?sort=new|volume|mcap&limit=1..40[&cursor=][&q=][&stage=curve|graduated][&quote=eth|other][&maxTax=bps][&minVol=usd][&minMcap=usd]` — Launch Feed
```jsonc
{ "sort": "new", "count": 40, "pageSize": 40, "filtered": 0, "nextCursor": "1797875917.0xfc7f…",   // pass back as cursor= for the next (older) page
  "quoteUsd": 1474.75, "source": "https://ponsfamily.com/api/launches", "cachedAt": 1797881450, "ts": 1797881452, "filters": "…",
  "volUnread": false,   // true only when DexScreener AND GeckoTerminal refused the engine AND no last good value exists for any listed token (volUsd null for that reason). The site then reads DexScreener in the browser for display only.
  // Market cache: main pools are read in batches of ≤ 30 CAs (DexScreener /tokens/v1 returns ONE pair per token), each CA at most once a minute;
  // all-pairs totals (DexScreener /token-pairs, one call per token, ≤ 8 per request, one after another and stopping at the first refusal, heaviest first; for the feed they run after the response) every 90 s for tokens with
  // several pairs and every 15 min for tokens with one (the batch keeps that one pair current); GeckoTerminal's token totals stand in when DexScreener refuses
  // (after 5 min without a DexScreener total). A 429/1015 puts that source on backoff for the Cloudflare location (Retry-After, else 30 s doubling to 2 min);
  // the last good value per CA is kept in D1 and served up to 30 min old. volAgeSec (feed) / market.ageSec (token) = how old that value is. Browser reads never enter this cache.
  "items": [ {
    "ca": "0x7ceb…c6c5", "name": "1M Robin", "symbol": "1MROBIN", "artwork": "https://ipfs.io/ipfs/bafy…",   // ipfs:// → https://ipfs.io/ipfs/
    "stage": "graduated", "protocol": "v2", "createdAt": 1797881427, "ageSec": 25, "graduatedAt": 1797881427, "lastTradeAt": 1797881427,
    "priceUsd": 0.00000258, "mcapUsd": 2580.43, "volUsd": 44.24, "volScope": "all pairs", "pairs": 2, "liqUsd": 3120.5, "volSource": "dexscreener h24 · 2 pairs", "volAgeSec": 12,
    "mainPool": "uniswap …26ba", "change24hPct": -3.1, "changeSource": "dexscreener main pool", "trades": 1,
    // volUsd / liqUsd = 24 h volume / liquidity summed over all the token's Robinhood Chain pairs (DexScreener), GeckoTerminal's token total as fallback
    // (volScope "all pools"); volScope "main pool" (volSource "dexscreener h24 · main pool (uniswap …26ba)") until the all-pairs read of that token arrives.
    // null when neither has the token yet or the figure is not believable (> 50× mcap). change24hPct is the main pool's.
    // Pons's own volumeUsd is never passed through: it is not a 24 h figure. sort=volume ranks Pons's volume list plus the top 40 by mcap by volUsd (nulls last).
    "progress": null, "raisedQuote": null, "thresholdQuote": null,
    "taxBps": 250, "buyback": { "enabled": false, "lockedPct": null },
    "quote": { "symbol": "ETH", "address": "0x0000…", "isNative": true, "decimals": 18 },
    "feeRecipient": { "type": "creator", "address": "0x…", "distributor": null }, "deployer": "0x…",
    "pons": "https://ponsfamily.com/launchpad/0x…" } ] }
```
What Pons supports (tested 22 Dec 2026, politely): `limit` ≤ 40; `sort=newest` (always 40 rows, cursor = `"<createdAt>.<address>"`); `sort=volume` (Pons's own volume ranking; cursor = offset); default order = market cap (cursor = offset); `q=` search; `offset=` and stage filters are ignored by Pons — the engine filters `stage/quote/maxTax/minVol/minMcap` on the page it read (so `count` can be < `limit`; `filtered` says how many were dropped).
Pons sends no CORS header, so the browser must use this endpoint.

## 8. Q-Seed
Pulse object:
```json
{ "n": 0, "hour": "2026-12-22T19:00:00Z", "hourTs": 1797879600,
  "qrngHex": "0x<32 bytes>", "qrngSource": "Laboratory for Digitalisation (LfD), OTH Regensburg · ID Quantique Quantis QRNG PCIe · https://lfdr.de/QRNG/",
  "block": 143560945, "blockHash": "0x…", "prevSeed": "0x00…00", "seed": "0x…",
  "signer": "0x1a3b…6fca", "sig": "0x…", "createdAt": 1797881449, "message": "{…canonical statement…}" }
```
- `seed = keccak256(qrng ‖ blockHash ‖ prevSeed)` (3 × 32 bytes). Pulse 0 has `prevSeed = 0x` + 64 zeros; pulse n has `prevSeed` = seed of pulse n−1.
- `qrng` = 32 bytes from `https://lfdr.de/qrng_api/qrng?length=32&format=HEX`, run by the Laboratory for Digitalisation at OTH Regensburg; its page (https://lfdr.de/QRNG/) says the service is backed by an ID Quantique QRNG PCIe card. `block`/`blockHash` = latest Robinhood Chain block when the pulse was made.
- `sig` = EIP-191 personal_sign by the engine signer of `message` = canonical JSON of `{ block, blockHash, hour, issuer:"spynx.xyz", kind:"q-seed", n, prevSeed, qrngHex, qrngSource, seed, v:1 }`.
- Lazy: the first API request in each UTC hour makes that hour's pulse (no cron). An hour with no requests, or with the QRNG down, has no pulse — it is never filled with pseudo-random bytes. Failed tries are listed in `missedHours`.
- Check in the browser: `SpynxVerify.pulse(pulse, prevPulse, signer)` → `{ valid, seedMatch, sigValid, linkMatch }`.

`GET /api/seed/latest` → `{ pulse, currentHour, currentHourHasPulse, make: "exists"|"created"|"qrng-down"|"busy"|"raced"|"error", nextHourAt, lazy, signer, qrngSource, formula, signedMessage, missedHours: [ { hour, tries, error, lastTry, pulse: null } ], ts }`
`GET /api/seed/<n>` → `{ pulse, prevPulseSeed, ts }` · `GET /api/seed?from=&to=` (≤ 200, ascending) → `{ from, to, latest, pulses: [...], ts }` (no from/to = same as latest).

### Fair Pick — `POST /api/pick`
Body `{ "n": 12, "entries": ["0xabc…", "alice", …] | "one\nper\nline", "count": 3 }` (or `"seed": "0x…"` instead of `n`; ≤ 10,000 entries, each ≤ 200 chars, count ≤ 1000).
→ `{ pulse: { n, hour, seed, sig, signer } | null, seed, entries, entriesKeccak, count, winners: [ { k, index, entry } ], formula, ts }`
Rule (recompute anywhere): entries = trimmed non-empty lines in the given order (duplicates kept). For k = 0, 1, …, count−1:
`j = uint256(keccak256(seed ‖ uint32be(k))) mod remaining.length`, winner = `remaining[j]`, removed (no replacement). `index` = position in the original list. `entriesKeccak` = keccak256 of the entries joined by `\n`.
Browser: `SpynxVerify.pick(seed, entries, count)` gives the identical result.

## 9. Q-Bind
### Message (byte for byte; `\n` line endings, no trailing newline, UTF-8)
```
SPYNX Q-Bind v1
wallet: 0x<lowercase address>
chain: 4663
pq-alg: ML-DSA-65
pq-pubkey-sha3-256: 0x<64 lowercase hex>
robinhood-block: <decimal number> 0x<64 lowercase hex block hash>
issued: <YYYY-MM-DDTHH:MM:SSZ>
```
Build it with `SpynxVerify.bindMessage({ wallet, pqPubSha3, block, blockHash, issued })` (`issued` = ISO string or unix seconds).
- `pq-pubkey-sha3-256` = `0x` + sha3_256(the raw 1952-byte ML-DSA-65 public key).
- Block: take the latest from `GET /api/chain` (`block`, `blockHash`). It must exist with that hash and be ≤ 30 min old at POST time.
- `issued` within ±10 min of the engine clock.
- `walletSig` = EIP-191 `personal_sign` over the UTF-8 message (e.g. `personal_sign(hexUtf8(message), wallet)`), 65 bytes hex.
- `pqSig` = `ml_dsa65.sign(utf8(message), secretKey)` — pure ML-DSA-65 (FIPS 204), empty context, no prehash; hedged or deterministic both verify. @noble/post-quantum **0.8.0** (`verify(sig, msg, publicKey)`).

### `POST /api/bind`
Body `{ "message": "…", "walletSig": "0x…", "pqPub": "0x<1952 bytes hex>", "pqSig": "0x<3309 bytes hex>", "wallet"?: "0x…" }`
(`pqPublicKey` is accepted as an alias of `pqPub`; hex with or without `0x`, base64 also accepted.)
→ `201` `{ "id": "qb_<20 hex>", "existing": false, "binding": {…full…}, "bindingReceipt": { signer, message, signature }, "receipt": {…} }`
(the same message again → `200` with `existing: true` and the stored binding; `id` = `qb_` + first 20 hex of keccak256(message)).
Errors: `bad_message`, `wallet_mismatch`, `stale_issued`, `bad_wallet_sig`, `pq_hash_mismatch`, `bad_pq_sig`, `bad_block`, `old_block`, `too_many` (20 per wallet), `rate_limited`.

Binding object (`full` = with the signed material, so anyone can re-verify):
```jsonc
{ "id": "qb_…", "wallet": "0x…", "pqAlg": "ML-DSA-65", "pqPubSha3": "0x…", "block": 143561000, "blockHash": "0x…", "blockTime": 1797881600,
  "issued": "2026-12-22T19:33:20Z", "accepted": 1797881610, "url": "https://spynx.xyz/registry#qb_…",
  "claim": "Whoever controlled 0x… and this ML-DSA-65 key signed this message no earlier than Robinhood block N and no later than <time>.",
  // full only:
  "message": "SPYNX Q-Bind v1\n…", "walletSig": "0x…", "pqPub": "0x…", "pqSig": "0x…",
  "bindingReceipt": { "signer": "0x…", "message": "{canonical JSON}", "signature": "0x…" } }
```
`bindingReceipt.message` = canonical JSON of `{ accepted, block, blockHash, blockTime, id, issued, issuer:"spynx.xyz", kind:"q-bind", messageKeccak, pqAlg, pqPubSha3, v:1, wallet }`, signed (EIP-191) by the engine signer. Check: `SpynxVerify.statement(bindingReceipt, signer)`; re-verify both signatures: `SpynxVerify.bind(binding)`.

`GET /api/bind/<address>` → `{ wallet, count, bound, bindings: [full…] }` (newest first, ≤ 20) · `GET /api/bind/<qb_id>` → `{ binding: full }`
`GET /api/registry?limit=1..100&cursor=` → `{ total, items: [light…], nextCursor }` (newest first; `&full=1` → full objects, limit ≤ 10).

## 10. `GET /api/stats`
`{ walletsScanned, scans, bindings, pulses, lastPulse, launchesSeen, note, ts }` (cached 30 s). `walletsScanned` = distinct addresses (kept only as salted hashes).

## 11. MCP — `POST /mcp`
Streamable HTTP, JSON-RPC 2.0, JSON responses (no SSE), no session state, no key. `initialize`, `ping`, `tools/list`, `tools/call`.
Tools: `scan_address {address}`, `token_radar {ca}`, `launch_feed {sort?, limit?, stage?, quote?, maxTax?, minVol?}`, `latest_seed {n?}`, `verify_binding {address | id | message+walletSig+pqPub+pqSig}`.
Each tool result's `structuredContent` (and the same JSON in `content[0].text`) ends with a `receipt` exactly like REST, with `path = "mcp:<tool>"`.
```bash
curl -s https://spynx.pages.dev/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"scan_address","arguments":{"address":"0x15d24b87794b22c283138149560136fce2e0aca1"}}}'
```
Client config: `{ "mcpServers": { "spynx": { "type": "http", "url": "https://spynx.xyz/mcp" } } }`

## 12. Deep links (served by the engine)
`/scan/<address>` and `/radar/<ca>` return the static `/app` page (env `DEEP_PAGE` can change it); the page reads `location.pathname`.
Page paths `/`, `/app`, `/verify`, `/roadmap`, `/docs`, `/token`, `/registry` pass through the engine only so that `CANON_HOST` (set at domain time) can 301 `*.pages.dev`/www to the domain; `*.pages.dev` responses get `X-Robots-Tag: noindex`.

## 13. Deploy and tests (engine folder `engine/`)
- `python3 -I deploy.py` — combined deploy to production `spynx.pages.dev` (site folder `site/` + engine). `--branch NAME` → preview at `https://NAME.spynx.pages.dev` (production untouched). `--engine-only` → placeholder page. `--canon spynx.xyz` once the domain exists.
- `python3 -I build.py && node tests/local.test.mjs` — fake-network suite (every endpoint, every Q-Bind failure, seed chain incl. QRNG-down hour, MCP, rate limit, receipts on every response, RPCs that rate-limit like they do from Cloudflare: holders=50 / tokens=25 / exposure ×50 still complete, an unreadable holder/token is listed + reported).
- `node tests/stress-5x.mjs https://<branch>.spynx.pages.dev` — 5× `holders=50` + 5× `tokens=25` on real data · `node tests/stress-fresh.mjs <url>` — 6 Pons tokens × 50–60 fresh holders + `tokens=60`.
- `BASE=https://spynx.pages.dev node tests/remote.mjs` — real-data suite; it makes one throwaway binding (prints `TEST_BINDING`), then `python3 -I dbq.py --remove-binding <id>` and `python3 -I dbq.py --reset-scan-stats`.
- `node tests/recover.live.mjs` (kit/recover.js on ~600 live txs, 4 chains) · `node tests/recover.sxc.mjs` (same with the site's SXC bundle).

## 14. curl examples
```bash
B=https://spynx.pages.dev
curl -s $B/api/health
curl -s $B/api/chain
curl -s "$B/api/scan?address=0x15d24b87794b22c283138149560136fce2e0aca1"
curl -s "$B/api/recover?chain=4663&tx=0x7abca8191531f7f2502e995acbc07e6fc529721dd86e05c7675566fdb955ce33"
curl -s "$B/api/token?ca=0x07ebb29a38fbcb41563817e5e19f2cec619c90d2"
curl -s "$B/api/feed?sort=new&limit=20"
curl -s "$B/api/feed?sort=volume&stage=graduated&quote=eth&maxTax=200"
curl -s $B/api/seed/latest
curl -s -X POST $B/api/pick -H 'content-type: application/json' -d '{"n":0,"entries":["alice","bob","carol"],"count":1}'
curl -s $B/api/registry
curl -s $B/api/stats
```

## 16. Telegram helper @spynxxyz_bot (src/tg.js)
- `POST /api/tg/hook` — Telegram only: header `X-Telegram-Bot-Api-Secret-Token` must equal `TG_SECRET` (else 403); answers `ok` at once, work runs in `waitUntil`.
- `GET /api/tg/setup` — admin (`Authorization: Bearer ADMIN_KEY`): setWebhook (url https://spynx.xyz/api/tg/hook, secret, allowed_updates message/callback_query/chat_member/my_chat_member, old queue dropped the first time), setMyCommands, descriptions → `{ ok, webhook: { url, pending, lastError, allowedUpdates }, ai }`.
- `GET /api/tg/preview?q=` — admin: the reply the bot would send for `/command args` or a question, without sending.
- Commands: `/scan 0x…` (grade, value at risk, link /scan/<addr>), `/radar 0x…|Pons link` (Pons panel, market: volume and liquidity over all pairs with the scope named, exposed % from the last browser Radar run ≤ 24 h, link), `/seed`, `/stats` (block, Pons launches 1 h, Q-Seed; wallets scanned ≥ 50 and Q-Binds ≥ 10 only), `/price` `/ca` `/buy` ("CA coming soon" until config.js has the CA; then Pons link + 24 h volume and liquidity summed over all pairs, "(all N pairs, DexScreener)", 24 h change labelled "(main pool)"), `/links`, `/help`.
- CA and links come from the site's `config.js` (read through ASSETS, cached 60 s): X only once `links.x` is set; group = t.me/spynxchat (`TG_GROUP`).
- Group: join → muted until "I'm human"; bots added by non-admins banned; other groups left. Non-admin messages with an outside link, a foreign address (allowed as /scan or /radar argument and inside spynx.xyz links) or DM/wallet bait are deleted (notice removed after 30 s; 2nd strike = 24 h mute). Whitelist: spynx.xyz, t.me/<channel>, t.me/spynxchat, ponsfamily.com/launchpad/<CA> (after launch), x.com/<handle> (once set).
- AI: Workers AI binding `AI` (`@cf/meta/llama-3.1-8b-instruct-fast`, fallback `…-instruct`); OpenRouter first only if `OPENROUTER_KEY` is set and returns 200. Gate first: regex (weapons/CBRN/poison-harm/minors/self-harm) + `@cf/meta/llama-guard-3-8b` (S1/S3/S4/S9/S11). Output filter drops sentences with links off the whitelist, launch times, price talk, NFA/"promise of profit", roadmap/future talk, quantum-computer claims, Q-Day dates, other tickers; any foreign address → the CA answer. Cap `TG_AI_DAY` (default 200/day) + 20 per person/day.
- Buy alerts: dormant until config.js has the CA; checked lazily (≤ 1/min, only on CANON_HOST) from GeckoTerminal trades of the token's Pons pool; buys ≥ `TG_BUY_MIN` USD (default 100) → one post to channel + group, at most one per 2 min (buys in between summed); the first check only remembers "now".
- Secrets `TG_BOT_TOKEN` (Keychain spynx/spynx-tg-bot), `TG_SECRET` (spynx-tg-secret), `ADMIN_KEY` (spynx-admin-key): Cloudflare secrets set by deploy.py, never logged. Tests: `node tests/tg.test.mjs`.

## 15. `/llms.txt` (SITE serves this text as a static file)
```text
# SPYNX

> SPYNX is a quantum-readiness terminal for Robinhood Chain (chainId 4663). Every Ethereum-style wallet that has signed a transaction has published its public key; a large fault-tolerant quantum computer running Shor's algorithm could derive the private key from it. Nobody knows when such a computer will exist. SPYNX shows which wallets are exposed and how much value sits behind them, reads Pons token launches live, publishes an hourly quantum-randomness pulse, and lets anyone bind a post-quantum ML-DSA-65 key to a wallet. SPYNX does not run on a quantum computer.

All endpoints are free, need no key, return JSON with CORS *, and end every JSON response with an EIP-191 "receipt" signed by the SPYNX engine key (signer: GET /api/health). Rate limits are per IP.

## API (base https://spynx.xyz)
- [Health and signer](https://spynx.xyz/api/health): engine status and the receipt signer address
- [Chain ticker](https://spynx.xyz/api/chain): latest Robinhood Chain block, block hash, gas (gwei), ETH/USD
- [Q-Scan](https://spynx.xyz/api/scan?address=0x15d24b87794b22c283138149560136fce2e0aca1): exposure of an address on Robinhood Chain, Ethereum, Arbitrum and Base; nonce, balances, Robinhood tokens, first transaction, recovered public key with proof, value at risk, Q-Grade A–F with reasons
- [Recover a public key](https://spynx.xyz/api/recover?chain=4663&tx=0x7abca8191531f7f2502e995acbc07e6fc529721dd86e05c7675566fdb955ce33): secp256k1 public key from any signed transaction (legacy, EIP-155, 2930, 1559, 4844, 7702)
- [Token Radar](https://spynx.xyz/api/token?ca=0x07ebb29a38fbcb41563817e5e19f2cec619c90d2): Pons settings read live (quote, fee recipient, creator tax, stage, deployer, buyback), market data, top holders with labels and exposure, % of supply in exposed wallets, flags
- [Launch Feed](https://spynx.xyz/api/feed?sort=new&limit=20): newest Pons launches on Robinhood Chain (sort=new|volume|mcap; filters stage, quote, maxTax, minVol, minMcap, q)
- [Q-Seed](https://spynx.xyz/api/seed/latest): hourly pulse, seed = keccak256(qrng ‖ blockHash ‖ prevSeed), signed and chained; /api/seed/<n>, /api/seed?from=&to=
- Fair Pick: POST /api/pick {n, entries, count}: deterministic draw from a pulse anyone can recompute
- Q-Bind: POST /api/bind {message, walletSig, pqPub, pqSig}; GET /api/bind/<address>; GET /api/registry
- [Stats](https://spynx.xyz/api/stats)

## MCP
- Endpoint: https://spynx.xyz/mcp (Streamable HTTP, JSON-RPC, no key)
- Tools: scan_address, token_radar, launch_feed, latest_seed, verify_binding

## Docs
- [API and MCP docs](https://spynx.xyz/docs)
- [Verify it yourself](https://spynx.xyz/verify)
```
