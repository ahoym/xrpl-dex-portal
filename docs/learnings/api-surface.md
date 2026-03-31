<!-- scan-metadata
agent: API Surface
commit: 54a7886
branch: main
date: 2026-02-26
-->

# API Surface

## Endpoints Overview

18 route files define **21 HTTP handlers** (14 GET, 7 POST) across 5 resource groups. There is no API versioning -- all routes live under `/api/` with no version prefix. No middleware file exists (`middleware.ts` is absent). No route guards, authentication layers, or rate-limit middleware are applied to any endpoint.

### Resource groups

| Group | Routes | Purpose |
|-------|--------|---------|
| Accounts | 8 handlers (6 GET, 2 POST) | Wallet generation, account info, balances, offers, transactions, trust lines, credentials, faucet funding |
| Credentials | 2 handlers (2 POST) | Accept and delete XRPL credentials |
| DEX | 5 handlers (4 GET, 1 POST + 1 POST cancel) | Order book, trades, market data, offer create/cancel, permissioned domains |
| Transfers | 1 handler (1 POST) | Send XRP or token payments |
| AMM | 1 handler (1 GET) | Automated Market Maker pool info |

## Key Findings

1. **Rate limiter is defined but never used.** `lib/rate-limit.ts` exports a token-bucket `rateLimit()` function, but no API route imports it. Every endpoint is unprotected against request flooding. The CLAUDE.md claims "Rate limited via token-bucket" -- this is incorrect at commit 54a7886.

2. **Wallet seeds are sent in plaintext request bodies.** All mutation endpoints (POST) require `seed` or `senderSeed` in the JSON body. There is no encryption, no session management, and no auth headers. The seed is the sole authentication mechanism -- anyone with the seed controls the wallet.

3. **XRPL WebSocket client is a process-global singleton.** `lib/xrpl/client.ts` maintains exactly one `Client` instance. Switching networks disconnects the old connection and creates a new one. Concurrent requests targeting different networks will race on this singleton.

4. **Market-data endpoint is a composite aggregation.** `GET /api/dex/market-data` fetches both the order book and trade history in a single call, with independent try/catch blocks allowing partial responses (either `orderbook` or `trades` can be `null`).

5. **Error messages are environment-gated.** `apiErrorResponse()` returns the real `Error.message` in non-production environments but a generic fallback string in production. This applies to all 500-level errors.

6. **Permissioned DEX support is woven throughout.** Three endpoints (`orderbook`, `trades`, `market-data`) accept an optional `domain` query param (64-char hex domain ID) that switches to permissioned order book fetching via `book_offers` with domain filtering. Offer creation accepts an optional `domainID` body field.

7. **Trades are cached in-memory on the server.** `lib/xrpl/trades.ts` maintains a `Map<string, Trade[]>` cache keyed by network + currency pair + domain. New trades merge with cached trades, dedup by hash, sort by time desc, and cap at 50. This cache persists across requests within the same Node.js process.

## REST Endpoints

### Accounts

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| POST | `/api/accounts/generate` | Generate new wallet keypair; auto-fund on testnet/devnet via faucet | None (body: `{ network? }`) |
| GET | `/api/accounts/[address]` | Account info from XRPL ledger | None (query: `?network=`) |
| POST | `/api/accounts/[address]/fund` | Fund existing account via testnet/devnet faucet | None (body: `{ network }`) |
| GET | `/api/accounts/[address]/balances` | XRP balance + all trust line balances | None (query: `?network=`) |
| GET | `/api/accounts/[address]/offers` | Open DEX offers (paginated) | None (query: `?network=&limit=&marker=`) |
| GET | `/api/accounts/[address]/transactions` | Transaction history | None (query: `?network=&limit=`) |
| GET | `/api/accounts/[address]/trustlines` | List trust lines | None (query: `?network=`) |
| POST | `/api/accounts/[address]/trustlines` | Set a trust line | Seed in body (body: `{ seed, currency, issuer, limit, network? }`) |
| GET | `/api/accounts/[address]/credentials` | List credentials where address is Subject | None (query: `?network=`) |

### Credentials

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| POST | `/api/credentials/accept` | Accept a credential issued to the wallet | Seed in body (body: `{ seed, issuer, credentialType, network? }`) |
| POST | `/api/credentials/delete` | Delete a credential | Seed in body (body: `{ seed, issuer, credentialType, network? }`) |

### DEX

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| GET | `/api/dex/orderbook` | Order book for a currency pair (supports permissioned domains) | None (query: `?network=&base_currency=&base_issuer=&quote_currency=&quote_issuer=&domain=`) |
| GET | `/api/dex/trades` | Recent trades for a currency pair | None (query: `?network=&base_currency=&base_issuer=&quote_currency=&quote_issuer=&domain=`) |
| GET | `/api/dex/market-data` | Composite: order book + trades + depth in one call | None (query: same as orderbook + trades) |
| POST | `/api/dex/offers` | Create a DEX offer | Seed in body (body: `{ seed, takerGets, takerPays, flags?, expiration?, offerSequence?, domainID?, network? }`) |
| POST | `/api/dex/offers/cancel` | Cancel an existing DEX offer | Seed in body (body: `{ seed, offerSequence, network? }`) |
| GET | `/api/dex/domains/[domainId]` | Fetch permissioned domain info (owner, accepted credentials) | None (query: `?network=`) |

### Transfers

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| POST | `/api/transfers` | Send XRP or issued currency payment | Seed in body (body: `{ senderSeed, recipientAddress, currencyCode, amount, issuerAddress?, destinationTag?, network? }`) |

### AMM

| Method | Path | Description | Auth |
|--------|------|-------------|------|
| GET | `/api/amm/info` | AMM pool info for a currency pair (reserves, LP token, fees, spot price) | None (query: `?network=&base_currency=&base_issuer=&quote_currency=&quote_issuer=`) |

## Request/Response Models

### Request Models (defined in `lib/xrpl/types.ts`)

**`TransferRequest`** -- Used by `POST /api/transfers`
| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `senderSeed` | `string` | Yes | Wallet seed for signing |
| `recipientAddress` | `string` | Yes | XRPL classic address |
| `currencyCode` | `string` | Yes | `"XRP"` or issued currency code |
| `amount` | `string` | Yes | Must be positive finite number |
| `issuerAddress` | `string` | No | Required for non-XRP currencies |
| `destinationTag` | `number` | No | XRPL destination tag |
| `network` | `string` | No | Defaults to `"mainnet"` |

**`TrustLineRequest`** -- Used by `POST /api/accounts/[address]/trustlines`
| Field | Type | Required |
|-------|------|----------|
| `seed` | `string` | Yes |
| `currency` | `string` | Yes |
| `issuer` | `string` | Yes |
| `limit` | `string` | Yes |
| `network` | `string` | No |

**`CreateOfferRequest`** -- Used by `POST /api/dex/offers`
| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `seed` | `string` | Yes | |
| `takerGets` | `DexAmount` | Yes | What the offer maker is selling |
| `takerPays` | `DexAmount` | Yes | What the offer maker wants in return |
| `flags` | `OfferFlag[]` | No | `"passive"`, `"immediateOrCancel"`, `"fillOrKill"`, `"sell"`, `"hybrid"` |
| `expiration` | `number` | No | Positive integer (Ripple epoch) |
| `offerSequence` | `number` | No | Non-negative integer, replaces existing offer |
| `domainID` | `string` | No | 64-char uppercase hex |
| `network` | `string` | No | |

**`DexAmount`** -- Nested in `CreateOfferRequest` and used by `validateDexAmount()`
| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `currency` | `string` | Yes | `"XRP"` or issued currency code |
| `value` | `string` | Yes | Must be positive finite number |
| `issuer` | `string` | No | Required for non-XRP currencies |

**`CancelOfferRequest`** -- Used by `POST /api/dex/offers/cancel`
| Field | Type | Required |
|-------|------|----------|
| `seed` | `string` | Yes |
| `offerSequence` | `number` | Yes |
| `network` | `string` | No |

**`AcceptCredentialRequest`** / **`DeleteCredentialRequest`** -- Used by `POST /api/credentials/accept` and `POST /api/credentials/delete`
| Field | Type | Required |
|-------|------|----------|
| `seed` | `string` | Yes |
| `issuer` | `string` | Yes |
| `credentialType` | `string` | Yes |
| `network` | `string` | No |

### Response Models

**`GenerateAccountResponse`** (defined in `lib/xrpl/types.ts`) -- Returned by `POST /api/accounts/generate`
| Field | Type | Notes |
|-------|------|-------|
| `address` | `string` | XRPL classic address |
| `seed` | `string` | Secret seed for signing |
| `publicKey` | `string` | |
| `balance` | `string` | `"0"` on mainnet, funded amount on testnet/devnet |

**`ApiError`** (defined in `lib/xrpl/types.ts`) -- Used across all error responses
```typescript
{ error: string }
```

**Success responses for mutations** -- `POST` endpoints that submit transactions return:
```typescript
{ result: <raw XRPL TxResponse.result> }  // status 201
```

**Transaction failure responses** -- When a transaction is rejected by the ledger:
```typescript
{ error: "<friendly message> (<engine result code>)", result: <raw XRPL TxResponse.result> }  // status 400
```

**Balances response** -- `GET /api/accounts/[address]/balances`:
```typescript
{ address: string, balances: CurrencyBalance[] }
// CurrencyBalance: { currency: string, value: string, issuer?: string }
```

**Orderbook response** -- `GET /api/dex/orderbook`:
```typescript
{ base: { currency, issuer? }, quote: { currency, issuer? }, buy: NormalizedOffer[], sell: NormalizedOffer[], depth: DepthSummary }
```

**AMM info response** -- `GET /api/amm/info`:
```typescript
{ exists: boolean, account?: string, asset1Currency, asset1Issuer?, asset1Value, asset2Currency, asset2Issuer?, asset2Value, lpTokenCurrency, lpTokenIssuer, lpTokenValue, tradingFee: number, tradingFeeFormatted?: string, spotPrice: string, auctionSlot?: {...}, voteSlots?: [...], asset1Frozen?: boolean, asset2Frozen?: boolean }
```
When the AMM pool does not exist, `exists: false` is returned with zeroed values.

**Market-data response** -- `GET /api/dex/market-data`:
```typescript
{ base: {...}, quote: {...}, orderbook: { buy, sell } | null, depth: DepthSummary | null, trades: Trade[] | null }
```
Both `orderbook` and `trades` can independently be `null` on partial failure.

## API Conventions

### Network Selection

- **Reads (GET):** Network is passed as query param `?network=mainnet|testnet|devnet`. Defaults to `"mainnet"` when missing or unrecognized.
- **Writes (POST):** Network is passed in the JSON request body as `network`. Same default behavior.
- Resolution is handled by `resolveNetwork()` in `lib/xrpl/networks.ts`, which silently falls back to `DEFAULT_NETWORK` (`"mainnet"`) for unknown values.

### Authentication

There is no session-based or token-based authentication. Mutation endpoints require the wallet `seed` (secret key) in the request body. The seed is used to derive the wallet via `Wallet.fromSeed()` and sign transactions server-side. Some endpoints additionally validate that the seed-derived address matches a URL parameter (`requireWallet(seed, expectedAddress)`).

### Error Format

All errors follow the `ApiError` shape: `{ error: "message string" }`. Status codes:
- **400**: Validation failures, invalid seed, transaction rejected by ledger
- **404**: Account not found (`actNotFound`) or domain not found (`entryNotFound`)
- **500**: Unhandled server errors (generic message in production, real error in dev)
- **502**: Upstream faucet failure (fund endpoint only)

Transaction failures include the raw XRPL result alongside the error: `{ error: "<friendly> (<code>)", result: {...} }`.

Friendly error messages for common `tec*` codes are maintained in `lib/xrpl/transaction-errors.ts` (9 codes mapped).

### Validation

Validation is imperative, not schema-based. `lib/api.ts` provides composable validators:
- `validateRequired(body, fields)` -- checks for truthy values
- `validateAddress(address, fieldName)` -- XRPL classic address format via `isValidClassicAddress()`
- `validatePositiveAmount(amount, fieldName)` -- finite positive number
- `validateDexAmount(amount, fieldName)` -- composite: currency + value + issuer for non-XRP
- `validateCurrencyPair(request)` -- validates base/quote currency pair query params
- `validateCredentialType(type)` -- non-empty, max 128 chars
- `validateSeedMatchesAddress(wallet, address)` -- seed-to-address consistency
- `requireWallet(seed, expectedAddress?)` -- derives wallet + optional address check

Each validator returns `null` on success or a `Response` (status 400) on failure. Routes chain validators with early-return pattern.

### Pagination

Only two endpoints support pagination:
- `GET /api/accounts/[address]/offers`: `?limit=` (default 200, max 400) + `?marker=` (opaque cursor from XRPL). Marker is validated for length (1-256 chars).
- `GET /api/accounts/[address]/transactions`: `?limit=` (default 20, max 400). No marker support.

### Response Status Codes

- **200**: Successful reads
- **201**: Successful transaction submissions (mutations that write to the XRPL ledger)
- **400/404/500/502**: Errors (see Error Format above)

### Caching

Cache-Control headers are set on specific endpoints:
- `POST /api/accounts/generate`: `no-store` (prevents caching of wallet secrets)
- `GET /api/dex/orderbook`, `GET /api/dex/trades`, `GET /api/dex/market-data`: `s-maxage=3, stale-while-revalidate=6`
- `GET /api/amm/info` (when AMM exists): `s-maxage=3, stale-while-revalidate=6`
- `GET /api/amm/info` (when AMM does not exist): `s-maxage=10, stale-while-revalidate=20`
- All other endpoints: no Cache-Control header set

## Middleware & Filters

**No middleware exists.** There is no `middleware.ts` file at the project root or in `app/`. No Edge Runtime middleware runs before route handlers.

**Security headers are applied via `next.config.ts`** (not middleware) on all paths (`/:path*`):
- `X-Frame-Options: DENY` -- prevents embedding in iframes
- `X-Content-Type-Options: nosniff` -- prevents MIME type sniffing
- `Content-Security-Policy`:
  - `default-src 'self'`
  - `script-src 'self' 'unsafe-inline'`
  - `style-src 'self' 'unsafe-inline'`
  - `img-src 'self' data:`
  - `font-src 'self'`
  - `connect-src 'self'` -- browser can only connect to same origin; XRPL WebSocket calls are server-side only
  - `frame-ancestors 'none'`

**Rate limiting (`lib/rate-limit.ts`)** implements a token-bucket algorithm with auto-cleanup of stale entries, but is **not wired into any route handler**. It is dead code at this commit.

## Gotchas

1. **`resolveNetwork()` silently falls back to mainnet.** Passing an invalid network string (e.g., `"staging"`) does not produce an error -- it logs a debug message and defaults to `"mainnet"`. This means a typo in the network parameter could silently operate against mainnet with real funds.

2. **Global XRPL client singleton races on network switching.** `lib/xrpl/client.ts` maintains one `Client` globally. If two concurrent requests target different networks, the second call disconnects the first's connection. There is no locking or per-request isolation.

3. **`POST /api/accounts/[address]/trustlines` has both GET and POST.** This is the only route file that exports two HTTP method handlers. The GET fetches trust lines, the POST creates one. The address in the URL must match the seed-derived address for POST but is only used as a lookup key for GET.

4. **Offers endpoint uses `account_objects` instead of `account_offers`.** `GET /api/accounts/[address]/offers` uses `account_objects` with `type: "offer"` instead of the `account_offers` command. This is deliberate -- `account_objects` returns full ledger entries including `DomainID` for permissioned domain offers, which `account_offers` omits.

5. **Market-data endpoint allows partial responses.** Unlike other endpoints that fail entirely on error, `GET /api/dex/market-data` wraps orderbook and trades fetches in independent try/catch blocks. Either can be `null` in the response while the other succeeds. Clients must handle this.

6. **Fund endpoint proxies to external faucet.** `POST /api/accounts/[address]/fund` makes an HTTP request to the Ripple-operated testnet/devnet faucet (`https://faucet.*.rippletest.net/accounts`). This is the only endpoint that makes outbound HTTP (non-WebSocket) calls. It returns 502 if the faucet is down.

7. **Account-not-found handling varies by endpoint.** Balances, trust lines, and credentials return empty arrays with 200 status when the account doesn't exist on the ledger. Account info, offers, and transactions return 404. This inconsistency is intentional -- the empty-array endpoints support UI flows where a new wallet hasn't been funded yet.

8. **Credential type max length is 128 characters** (before hex encoding), enforced by `validateCredentialType()`. This is distinct from the currency code max length of 40 characters (hex-encoded). The two encoding schemes are different: credentials use raw UTF-8-to-hex, currencies use zero-padded 40-char hex.

9. **Trade cache has no TTL.** The in-memory trades cache in `lib/xrpl/trades.ts` grows up to 50 entries per cache key and is never evicted based on time. It persists for the lifetime of the Node.js process. The rate-limit module has cleanup logic, but the trades cache does not.

## Cross-references
- Request/response type definitions: `docs/learnings/data-model.md` (full field listings for all types)
- Business logic behind endpoints: `docs/learnings/processing-flows.md` (11 workflows traced end-to-end)
- XRPL client singleton: `docs/learnings/integrations.md` (connection lifecycle, network switching)
- Rate limiter implementation: `docs/learnings/config-ops.md` (dead code analysis)

## Scan Limitations

- **No runtime testing performed.** All findings are based on static code analysis. Actual behavior under concurrent requests, network failures, or edge cases was not verified.
- **XRPL response shapes not fully explored.** The raw XRPL responses returned by transaction submission endpoints (`result` field) were not mapped -- they pass through the xrpl.js library's `TxResponse.result` type.
- **Wallet adapter layer not covered.** `lib/wallet-adapters/` contains client-side adapter code for Crossmark, GemWallet, Xaman, and MetaMask Snap that construct API calls to these same endpoints. That layer was out of scope for this API surface scan.
- **E2E tests not analyzed.** `e2e/` contains Playwright tests that exercise these endpoints against testnet. Their coverage and assertions were not reviewed.
