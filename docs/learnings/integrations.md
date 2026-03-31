<!-- scan-metadata
agent: Integrations
commit: 54a7886
branch: main
date: 2026-02-26
-->

# Integrations

## Overview

The codebase integrates with **6 external services/providers**, all centered on the XRP Ledger ecosystem. There are no databases, no third-party analytics, no authentication services, and no external REST APIs beyond the XRPL faucet. All outbound network traffic originates from **server-side API routes** (via the singleton XRPL WebSocket client) or from **browser extension injected globals** (wallet adapters). The only environment variable for external services is `NEXT_PUBLIC_XUMM_API_KEY` for Xaman wallet integration.

## Key Findings

1. **All XRPL WebSocket traffic is server-side only.** The CSP header sets `connect-src 'self'`, which blocks browser-to-XRPL WebSocket connections. This works because the `xrpl` Client is only used in API routes (`app/api/`), never in client components. Moving XRPL calls to the client would silently fail due to CSP.

2. **Wallet seeds traverse the network on every mutation.** The seed-based adapter (`SeedWalletAdapter`) sends the wallet seed in the POST body to internal API routes for every transaction (payment, offer, trustline, credential). This is by design (stateless API routes), but it means the seed is present in request bodies for `/api/transfers`, `/api/dex/offers`, `/api/accounts/[address]/trustlines`, `/api/credentials/accept`, and `/api/credentials/delete`.

3. **Extension wallet adapters never make network requests.** Crossmark, GemWallet, and MetaMask Snap all communicate through browser-injected globals (`window.ethereum` for MetaMask, SDK-injected globals for Crossmark/GemWallet). The transaction is built client-side (`build-transactions.ts`) and signed by the extension -- no seed ever leaves the browser.

4. **Xaman is architecturally different from other wallet adapters.** It's a mobile wallet, not a browser extension. It uses the `xumm` SDK to create payloads via the Xumm platform API (external HTTP calls from the browser), generates QR codes for mobile scanning, and subscribes to a WebSocket to wait for the user to sign on their phone. This is the only wallet adapter that makes outbound HTTP requests from the client.

5. **The XRPL faucet is the only non-WebSocket external HTTP call from the server.** `app/api/accounts/[address]/fund/route.ts` makes a `fetch()` to `https://faucet.altnet.rippletest.net/accounts` or `https://faucet.devnet.rippletest.net/accounts`. Mainnet has no faucet (`faucet: null`).

6. **No retry logic exists anywhere in the codebase.** Failed XRPL WebSocket connections get one reconnect attempt in `getClient()`. Failed API calls in hooks simply set error state. Failed faucet requests return a 502. There are no exponential backoff, circuit breaker, or retry-with-delay patterns.

7. **All wallet adapter SDKs are lazily loaded via dynamic `import()`.** Crossmark (`@crossmarkio/sdk`), GemWallet (`@gemwallet/api`), Xaman (`xumm`), and the QR code library (`qrcode`) are never statically imported -- they're loaded on first use to minimize bundle size.

## External Services

### 1. XRPL Network (WebSocket)

- **Purpose**: All ledger queries and transaction submissions
- **Type**: WebSocket (`wss://`)
- **Auth**: None (public nodes)
- **Endpoints**:
  - Mainnet: `wss://s1.ripple.com` (Ripple-operated)
  - Testnet: `wss://s.altnet.rippletest.net:51233` (Ripple-operated)
  - Devnet: `wss://s.devnet.rippletest.net:51233` (Ripple-operated)
- **Key operations** (via `xrpl` npm package `Client`):
  - `account_info` -- account data lookup
  - `account_lines` -- trust line enumeration
  - `account_objects` -- offers, credentials
  - `account_tx` -- transaction history (used for trade parsing and filled orders)
  - `getOrderbook()` -- order book (high-level SDK method wrapping `book_offers`)
  - `book_offers` -- raw order book requests (for permissioned domain filtering)
  - `ledger_entry` -- permissioned domain lookup
  - `amm_info` -- AMM pool information
  - `submitAndWait()` -- sign-and-submit with wait for validation
  - `fundWallet()` -- testnet/devnet faucet funding (via SDK method)
- **Error handling**: `try/catch` with `apiErrorResponse()` utility; specific checks for `actNotFound`, `entryNotFound`, `ammNotFound`
- **Code location**: `lib/xrpl/client.ts` (singleton), all `app/api/**/route.ts` files

### 2. XRPL Faucet (REST)

- **Purpose**: Fund wallets on testnet/devnet
- **Type**: REST (HTTP POST)
- **Auth**: None
- **Endpoints**:
  - `https://faucet.altnet.rippletest.net/accounts` (testnet)
  - `https://faucet.devnet.rippletest.net/accounts` (devnet)
- **Key operations**: `POST { destination: address }` to request XRP
- **Error handling**: Returns 502 on faucet failure with error text from faucet response
- **Code location**: `app/api/accounts/[address]/fund/route.ts`

### 3. Xumm Platform (REST + WebSocket)

- **Purpose**: Xaman (Xumm) mobile wallet transaction signing
- **Type**: REST API + WebSocket subscription (via `xumm` SDK)
- **Auth**: API key (`NEXT_PUBLIC_XUMM_API_KEY` env var, public/client-side)
- **Key operations**:
  - `xumm.authorize()` -- PKCE-based mobile wallet authentication
  - `xumm.payload.createAndSubscribe()` -- create a transaction payload, get QR code URL, subscribe to WebSocket for sign/reject events
  - `xumm.payload.get()` -- retrieve completed payload result (txid)
  - `xumm.logout()` -- best-effort session cleanup on disconnect
- **Error handling**: Checks for rejected payloads, expired payloads; `finally` block clears QR UI state
- **Code location**: `lib/wallet-adapter/xaman-adapter.ts`

### 4. Crossmark Browser Extension (Injected Global)

- **Purpose**: Browser extension wallet for transaction signing
- **Type**: Browser-injected page global via `@crossmarkio/sdk`
- **Auth**: User approval in extension popup
- **Key operations**:
  - `sdk.sync.isInstalled()` -- availability check
  - `sdk.async.detect(3000)` -- extension detection with 3s timeout
  - `sdk.async.signInAndWait()` -- user authentication
  - `sdk.async.signAndSubmitAndWait(tx)` -- sign and submit a transaction
- **Error handling**: Checks `meta.isRejected` for user rejection; extracts hash and result code from nested `resp.response.data`
- **Code location**: `lib/wallet-adapter/crossmark-adapter.ts`

### 5. GemWallet Browser Extension (Injected Global)

- **Purpose**: Browser extension wallet for transaction signing
- **Type**: Browser-injected page global via `@gemwallet/api`
- **Auth**: User approval in extension popup
- **Key operations**:
  - `api.isInstalled()` -- availability check
  - `api.getPublicKey()` -- connection/authentication
  - `api.sendPayment()`, `api.createOffer()`, `api.cancelOffer()`, `api.setTrustline()` -- purpose-built transaction methods
  - `api.submitTransaction()` -- generic fallback for transaction types without purpose-built methods (used for `CredentialAccept`, `CredentialDelete`)
- **Error handling**: Checks `resp.type === "reject"` for user rejection; `parseHashResponse()` shared helper
- **Code location**: `lib/wallet-adapter/gemwallet-adapter.ts`

### 6. MetaMask XRPL Snap (Injected Global)

- **Purpose**: XRPL transaction signing via MetaMask's Snap extension system
- **Type**: `window.ethereum` JSON-RPC via `wallet_invokeSnap`
- **Snap ID**: `npm:xrpl-snap`
- **Auth**: MetaMask Snap installation approval + per-transaction user approval
- **Key operations**:
  - `wallet_requestSnaps` -- install/ensure the XRPL Snap
  - `xrpl_changeNetwork` -- switch Snap to correct chain (mainnet=0, testnet=1, devnet=2)
  - `xrpl_getAccount` -- retrieve address and public key
  - `xrpl_signAndSubmit` -- sign and submit a transaction
- **Error handling**: Detects MetaMask error code 4001 (user rejection); handles Snap errors returned as resolved values (not rejections); `toError()` utility normalizes error shapes from RPC error objects
- **Code location**: `lib/wallet-adapter/metamask-snap-adapter.ts`

## Wallet Adapter System

### Architecture

The wallet adapter system uses a **strategy pattern** behind a `WalletAdapter` interface (`lib/wallet-adapter/types.ts`) that defines 8 methods: `isAvailable()`, `connect()`, `disconnect()`, `sendPayment()`, `createOffer()`, `cancelOffer()`, `setTrustline()`, `acceptCredential()`, `deleteCredential()`.

Five concrete implementations exist:

| Adapter | Communication | Signing Location | Lazy-Loaded SDK |
|---|---|---|---|
| `SeedWalletAdapter` | `fetch()` to internal API routes | Server-side (API route uses `submitAndWait`) | None |
| `CrossmarkAdapter` | Browser-injected global | Browser extension | `@crossmarkio/sdk` |
| `GemWalletAdapter` | Browser-injected global | Browser extension | `@gemwallet/api` |
| `XamanAdapter` | Xumm platform API + WebSocket | Mobile phone (QR scan) | `xumm` |
| `MetaMaskSnapAdapter` | `window.ethereum` JSON-RPC | Browser extension (Snap) | None (uses `window.ethereum`) |

### Transaction Flow

- **Seed adapter**: Sends seed + params to internal API route -> API route builds XRPL tx, signs with `Wallet.fromSeed()`, submits via XRPL client `submitAndWait()`.
- **Extension adapters (Crossmark, GemWallet, MetaMask)**: Client-side `build-transactions.ts` builds the unsigned XRPL transaction JSON -> SDK/extension signs and submits directly to the XRPL network. The server is not involved.
- **Xaman adapter**: Client-side `build-transactions.ts` builds the transaction -> `xumm` SDK creates a payload on the Xumm platform -> user scans QR / taps deeplink -> signs on mobile -> adapter polls via WebSocket subscription for result.

### Registry and Lazy Loading

`lib/wallet-adapter/index.ts` maintains an `ADAPTER_REGISTRY` array. Extension adapters are lazy-loaded via dynamic `import()` only when selected by the user. `createSeedAdapter()` and `loadExtensionAdapter()` are the public factory functions.

### Provider Integration

`lib/hooks/use-wallet-adapter.tsx` wraps the adapter system in React Context (`WalletAdapterProvider`). Key behaviors:
- Auto-creates a `SeedWalletAdapter` when the persisted wallet has `type: "seed"`
- Detects stale extension sessions after page reload (`needsReconnect` flag)
- Disconnects extension wallets on network switch
- Pipes Xaman QR payloads to React state for the `XamanSigningModal` component

## XRPL Network Integration

### Singleton Client Pattern

`lib/xrpl/client.ts` maintains a **single module-level** `Client` instance per process. Key behaviors:

1. **Network switching**: When `getClient(network)` is called with a different network than the current one, the existing client is disconnected and a new one is created for the requested network URL.
2. **Reconnection**: If the client exists for the right network but `isConnected()` returns false, it attempts one reconnect. On failure, it falls through to creating a fresh client.
3. **No connection pooling**: Single connection per Next.js server process. All API routes share this connection.

### Connection Lifecycle

- Created lazily on first API route request
- Persists across requests within the same Node.js process (Next.js hot module state)
- Disconnected only when switching networks or when reconnection fails
- No heartbeat or keep-alive mechanism beyond what the `xrpl` SDK provides internally
- No graceful shutdown handler

### Network Configuration

`lib/xrpl/networks.ts` defines three networks with hardcoded WebSocket URLs and faucet endpoints. The trust model comment in this file explicitly notes that compromising these URLs would allow transaction interception. The default network is **mainnet**.

### XRPL Commands Used

| Command | Route(s) | Purpose |
|---|---|---|
| `account_info` | `/accounts/[address]`, `/accounts/[address]/balances` | Account data, XRP balance |
| `account_lines` | `/accounts/[address]/balances`, `/accounts/[address]/trustlines` | Trust lines, issued currency balances |
| `account_objects` (offer) | `/accounts/[address]/offers` | Open offers (includes DomainID) |
| `account_objects` (credential) | `/accounts/[address]/credentials` | Credentials held by account |
| `account_tx` | `/accounts/[address]/transactions`, `/dex/trades`, `/dex/market-data` | Transaction history, trade parsing |
| `getOrderbook()` | `/dex/orderbook`, `/dex/market-data` | Combined buy/sell order book |
| `book_offers` | `/dex/orderbook`, `/dex/market-data` | Permissioned domain order book |
| `ledger_entry` | `/dex/domains/[domainId]` | Permissioned domain lookup |
| `amm_info` | `/amm/info` | AMM pool state |
| `submitAndWait()` | `/transfers`, `/dex/offers`, `/dex/offers/cancel`, `/accounts/[address]/trustlines`, `/credentials/accept`, `/credentials/delete` | Transaction submission |
| `fundWallet()` | `/accounts/generate` | Testnet/devnet wallet funding |

## Integration Patterns

### Client-Side Data Fetching

Two generic hooks abstract all client-to-API-route communication:

- **`useApiFetch`** (`lib/hooks/use-api-fetch.ts`): GET requests with `extractData` callback, refresh key, error state. Returns `T[]` (always an array).
- **`useApiMutation`** (`lib/hooks/use-api-mutation.ts`): POST requests with JSON body, error state.

All client-side `fetch()` calls target **internal API routes** (`/api/...`), never external services directly. This centralizes XRPL access on the server.

### Polling

`usePollInterval` (`lib/hooks/use-poll-interval.ts`) provides visibility-aware polling:
- Pauses when tab is hidden (via `usePageVisible`)
- In-flight guard prevents overlapping async calls
- 3-second interval for market data (order book + trades)
- No polling for balances, offers, or filled orders (refresh-key based)

### Rate Limiting

`lib/rate-limit.ts` implements an in-memory token-bucket rate limiter. It's defined but the middleware file (`middleware.ts`) was not found in the codebase -- it's possible rate limiting is referenced in the rate-limit module docs but not currently wired into middleware. The rate limiter uses a sliding window with configurable `max` tokens per `windowMs`, cleanup of stale buckets every 5 minutes, and returns `retryAfterMs` for rejected requests.

### Caching

- **Trade cache**: `lib/xrpl/trades.ts` maintains an in-memory `Map<string, Trade[]>` keyed by `"network:base:baseIssuer:quote:quoteIssuer:domain"`. New trades are merged and deduplicated by hash, sorted by time, capped at 50 entries.
- **HTTP cache headers**: Order book and market data responses use `Cache-Control: s-maxage=3, stale-while-revalidate=6`. AMM info uses `s-maxage=3` (or `s-maxage=10` when AMM doesn't exist).
- **No-store for sensitive data**: Account generation response uses `Cache-Control: no-store`.

### Error Handling

All API routes follow a consistent pattern via `lib/api.ts`:
- `apiErrorResponse(err, fallbackMessage, { checkNotFound })` -- standardized error responses
- `isAccountNotFound(err)` -- detects XRPL "actNotFound" errors -> 404
- `txFailureResponse(result)` -- maps XRPL engine result codes to human-readable messages via `lib/xrpl/transaction-errors.ts`
- Production mode hides raw error messages (uses fallback instead)

### QR Code Generation

`lib/hooks/use-qr-code.ts` dynamically imports the `qrcode` library and generates data URLs client-side. Used in two places:
1. Wallet address QR on setup and transact pages (for receiving payments)
2. Xaman signing modal (QR code for mobile wallet to scan the deeplink)

## Gotchas

1. **The XRPL client singleton is process-scoped, not request-scoped.** If a long-running request switches the client to a different network via `getClient(network)`, all concurrent requests share that new connection. In practice this is mitigated by the fact that network switching is user-initiated and uncommon, but race conditions are theoretically possible.

2. **Xaman adapter requires `NEXT_PUBLIC_XUMM_API_KEY` but there's no `.env` file.** The env var must be provided externally. The adapter's `isAvailable()` check returns `false` when the key is missing, silently disabling Xaman.

3. **GemWallet uses purpose-built methods where available but falls back to generic `submitTransaction`.** `CredentialAccept` and `CredentialDelete` use the generic path because GemWallet's SDK doesn't have specialized methods for those transaction types. This means the response shape may differ slightly from purpose-built methods.

4. **MetaMask Snap errors can arrive as resolved values, not rejections.** The `signAndSubmit` method in `metamask-snap-adapter.ts` explicitly checks for error objects in the resolved response (`"code" in resp && typeof resp.code === "number"`), because MetaMask doesn't always reject the promise on errors.

5. **Extension wallet sessions don't survive page reloads.** The `needsReconnect` flag in `use-wallet-adapter.tsx` detects when a persisted extension wallet type exists in localStorage but no adapter instance is loaded. The user must manually reconnect.

6. **XRPL network URLs are hardcoded with no override mechanism.** There's no env var or configuration to point to a different XRPL node. Changing the node requires editing `lib/xrpl/networks.ts`. The trust model comment in that file explicitly flags this as a security-sensitive file.

7. **Trade parsing fetches from the issuer account's transaction history, not a dedicated trades endpoint.** `fetchAndCacheTrades` calls `account_tx` on the issuer address and filters for `OfferCreate` transactions with successful fills. This means trade history quality depends on the issuer account's transaction volume -- high-volume issuers may push relevant trades out of the fetch window.

## Cross-references
- API route handlers that use the XRPL client: `docs/learnings/api-surface.md` (all 21 endpoints)
- Wallet adapter type definitions: `docs/learnings/data-model.md` §Wallet Adapter Types
- Transaction workflows: `docs/learnings/processing-flows.md` (dual-path mutation pattern)
- Network configuration: `docs/learnings/config-ops.md` §Network Configuration
- E2E tests that exercise integrations: `docs/learnings/testing.md` §E2E Testing Strategy

## Scan Limitations

- **E2E test infrastructure** (`e2e/`) was not explored. It connects to testnet with real network calls but is test infrastructure, not production integration.
- **Rate limiter wiring**: `lib/rate-limit.ts` defines the rate limiter, but no middleware.ts file was found that wires it to API routes. It's possible rate limiting is applied differently or not currently active. Grepping for actual `rateLimit(` invocations in route files was not performed.
- **The `xumm` SDK's internal HTTP/WebSocket behavior** was not traced beyond what's visible in `xaman-adapter.ts`. The SDK likely makes calls to `xumm.app` or similar domains, but the specific external URLs are encapsulated within the SDK.
- **Dynamic `import()` paths** for wallet SDKs were verified but the actual resolved modules' internal behavior (e.g., whether `@gemwallet/api` makes any network requests) was not audited.
