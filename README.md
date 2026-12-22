# SPYNX

**The quantum-readiness terminal for Robinhood Chain.** Every signature leaves a key. SPYNX finds yours before Q-Day.

Website: [spynx.xyz](https://spynx.xyz) · Telegram: [t.me/spynxxyz](https://t.me/spynxxyz)

Every Ethereum-style wallet that has signed a transaction has published its public key. A large fault-tolerant quantum computer running Shor's algorithm could derive the private key from it. Nobody knows when such a computer will exist. SPYNX shows which wallets are exposed and how much value sits behind them, reads Pons token launches live, publishes an hourly quantum-randomness pulse, and lets anyone bind a post-quantum ML-DSA-65 key to a wallet. SPYNX does not run on a quantum computer.

This repository holds the code that runs the site: the static front end and the engine behind its API.

## What is live

| Tool | What it does |
|---|---|
| **Q-Scan** | Any wallet on Robinhood Chain, Ethereum, Arbitrum and Base: public-key exposure, value at risk, Q-Grade. The public key is rebuilt from a signed transaction in your browser. |
| **Token Radar** | Pons launch settings read live, market data, labelled holders (pools and lockers marked) and the share of supply behind exposed keys. |
| **Launch Feed** | Every Pons launch, live, with filters and 24 h movers. |
| **Watchlist & alerts** | Starred wallets and tokens with browser notifications. |
| **Q-Bind** | Binds an ML-DSA-65 (FIPS 204) key to a wallet with two signatures; every binding lands in a public registry. |
| **Q-Seed** | An hourly pulse: 32 bytes from a public quantum random number generator, mixed with a Robinhood Chain block hash and the previous seed, then signed. |
| **Fair Pick** | Draws winners from a pulse; anyone can recompute the same result. |
| **Agent API & MCP** | REST endpoints (CORS, no key) and MCP tools for AI agents, plus `llms.txt`. |

## Check it yourself

- **Signed receipts.** Every JSON response from the API ends with a `receipt`: an EIP-191 signature by the engine key over the keccak256 of the response body. The signer is published at `GET /api/health`. Verify with `SpynxVerify.receipt(rawText, signer)` from `engine/kit/verify.js`, or with any EVM library: `ethers.verifyMessage(receipt.message, receipt.signature)`.
- **Q-Seed.** `seed = keccak256(qrng ‖ blockHash ‖ prevSeed)`. Each pulse links to the one before it. The QRNG source is the public service at [lfdr.de/QRNG](https://lfdr.de/QRNG/). An hour without a QRNG reading has no pulse; it is never filled with pseudo-random bytes. Verify with `SpynxVerify.pulse(pulse, prevPulse, signer)`.
- **Q-Bind.** Both signatures (wallet and ML-DSA-65) and the receipt are re-checked in the browser from the registry page.
- **Public-key recovery.** `engine/kit/recover.js` rebuilds a public key from any signed transaction; the site and the engine run the same file.

The full API contract is in [`engine/API.md`](engine/API.md).

## Layout

```
site/      static site (HTML, CSS, JS, assets); config.js holds the public token and link data
engine/
  src/     Cloudflare Pages Functions engine: scan, token radar, feed, seed, bind, MCP
  kit/     browser + engine kit: recover.js, verify.js, noble.js, pq.js (with their licences)
  tests/   local fake-network suite and live-data checks
  API.md   API contract
  schema.sql
```

## Run the tests

```bash
cd engine
node tests/local.test.mjs                               # fake-network suite, every endpoint
BASE=https://spynx.xyz node tests/remote.mjs            # real-data suite
node tests/recover.live.mjs                             # public-key recovery on live transactions
```

## Quick API examples

```bash
B=https://spynx.xyz
curl -s $B/api/health
curl -s "$B/api/scan?address=0x15d24b87794b22c283138149560136fce2e0aca1"
curl -s $B/api/seed/latest
curl -s $B/api/registry
```

MCP client config: `{ "mcpServers": { "spynx": { "type": "http", "url": "https://spynx.xyz/mcp" } } }`

## Official links

The only $SPYNX contract address is the one at the top of [spynx.xyz](https://spynx.xyz). The team never DMs first and never asks for a seed phrase.

## Licence

MIT, see [LICENSE](LICENSE). `engine/kit/noble.js` and `engine/kit/pq.js` bundle the MIT-licensed noble libraries by Paul Miller; their notices are kept next to them.
