# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Single-wallet DEX trading portal for the XRP Ledger. Built by adapting `xrpl-issued-currencies-manager` — stripped multi-wallet management and currency issuance. Added mainnet support, contacts for transactions, streamlined trust line management, permissioned DEX domain support, AMM integration, and a wallet adapter abstraction for browser extension wallets.

## Stack

- **Framework**: Next.js 16 (App Router) with React 19
- **Language**: TypeScript 5 (strict mode, path alias `@/*` → `./*`)
- **Styling**: Tailwind CSS 4 with dark mode
- **XRPL**: `xrpl` npm package v4.5.0
- **Math**: `bignumber.js` for all financial/trading calculations (never use native floats for currency math)
- **Package manager**: pnpm
- **Node**: 22 (via `.node-version` / `mise.toml`)

## Commands

```bash
pnpm install  # Install dependencies
pnpm dev      # Start dev server (http://localhost:3000)
pnpm build    # Production build (also serves as type-check — no separate tsc)
pnpm start    # Serve production build
pnpm lint     # ESLint (flat config, v9)
pnpm format        # Auto-fix Prettier formatting
pnpm format:check  # Prettier formatting check (CI runs this on changed files vs main)
```

```bash
pnpm test       # Run tests once (vitest run)
pnpm test:watch # Run tests in watch mode (vitest)
```

Tests use **Vitest** (v4, jsdom environment, globals enabled). Test files live alongside source as `*.test.ts` or in `__tests__/` directories. Path alias `@/*` is resolved in `vitest.config.ts`.

### E2E Tests

E2E smoke tests use **Playwright** (Chromium) against XRPL **testnet** with real network calls. Test files live in `e2e/`.

```bash
pnpm e2e          # Run all E2E tests
pnpm e2e:ui       # Playwright UI mode
pnpm e2e:headed   # Run with visible browser
pnpm e2e:report   # View HTML test report
```

The suite uses a **setup project** pattern: `e2e/global-setup.ts` generates a testnet wallet + RLUSD trust line and saves `storageState` to `.auth/wallet.json`. Trade and transact test projects depend on this setup and load the saved state automatically. The `setup.spec.ts` project runs independently in clean browser state.

## Architecture

### Pages

| Route       | Purpose                                                                  |
| ----------- | ------------------------------------------------------------------------ |
| `/`         | Redirects to `/setup`                                                    |
| `/setup`    | Wallet generation/import/connect (5 wallet types), trust line management, credential management, data import/export |
| `/transact` | Contacts manager, send XRP/tokens to contacts or ad-hoc addresses        |
| `/trade`    | DEX trading: order book, place orders, cancel orders, fill estimation (CLOB + AMM), AMM pool panel, domain selector, recent trades |

### App Shell

`app/layout.tsx` → `<Providers>` → `<NavBar>` → page content

- `Providers` (`app/components/providers.tsx`) wraps `AppStateProvider` (React Context)
- `NavBar` (`app/components/nav-bar.tsx`) — nav links: Setup, Trade, Transact + NetworkSelector
- No nested layouts — single flat layout for all routes

### State Flow

All client state flows through `AppStateProvider` (via `useAppState()` hook):

- Network selection → drives which localStorage keys are read
- `wallet` and `contacts` are per-network, stored in localStorage
- No server state / no database — everything is client-side localStorage
- `hydrated` flag gates rendering to avoid SSR mismatches
- API routes are stateless — wallet `seed` is sent from the client on each request

### Shared Components

Reusable UI components live in `app/components/`. Before creating a new component, check there first — it likely already exists (modals, loading states, balance formatting, explorer links, etc.).

### API Routes (`app/api/`)

18 route files expose 21 HTTP handlers (14 GET, 7 POST). See `docs/learnings/api-surface.md` for full request/response models.

| Route                             | Method   | Purpose                                                        |
| --------------------------------- | -------- | -------------------------------------------------------------- |
| `accounts/generate`               | POST     | Generate wallet (keypair on mainnet, funded on testnet/devnet) |
| `accounts/[address]`              | GET      | Account info                                                   |
| `accounts/[address]/balances`     | GET      | Account balances                                               |
| `accounts/[address]/credentials`  | GET      | Account credentials (issued to address)                        |
| `accounts/[address]/fund`         | POST     | Fund via testnet/devnet faucet                                 |
| `accounts/[address]/offers`       | GET      | Account's open offers (uses `account_objects` for domain support) |
| `accounts/[address]/transactions` | GET      | Transaction history                                            |
| `accounts/[address]/trustlines`   | GET/POST | List trust lines / Set trust line                              |
| `credentials/accept`              | POST     | Accept a credential                                            |
| `credentials/delete`              | POST     | Delete a credential                                            |
| `transfers`                       | POST     | Send payment (supports DestinationTag)                         |
| `dex/offers`                      | POST     | Create DEX offer (supports permissioned domains)               |
| `dex/offers/cancel`               | POST     | Cancel DEX offer                                               |
| `dex/orderbook`                   | GET      | Order book for a currency pair (supports domain filter)        |
| `dex/trades`                      | GET      | Recent trades for a pair                                       |
| `dex/market-data`                 | GET      | Composite: order book + trades + depth                         |
| `dex/domains/[domainId]`          | GET      | Permissioned domain info                                       |
| `amm/info`                        | GET      | AMM pool info for a currency pair                              |

### API Conventions

- All mutations send `{ network, seed, ... }` in the request body — no auth/sessions
- All reads take `?network=` and `?address=` as query params
- Successful reads return domain-specific shapes; mutations return `{ result: ... }` (status 201); errors return `{ error: "message" }`
- Validation is imperative via composable validators in `lib/api.ts` (not schema-based)

### Key Lib Modules

- `lib/types.ts` — Core types: `PersistedState`, `WalletInfo`, `Contact`, `BalanceEntry`, `OrderBookEntry`, `AmmPoolInfo`
- `lib/xrpl/client.ts` — Singleton XRPL WebSocket client per network
- `lib/xrpl/networks.ts` — Network configs (devnet, testnet, mainnet); default is **mainnet**
- `lib/xrpl/types.ts` — API request/response types, `DexAmount`, `toXrplAmount()`/`fromXrplAmount()`
- `lib/xrpl/currency.ts` — Currency code encoding (3-char standard, 4-20 non-standard → hex)
- `lib/xrpl/decode-currency-client.ts` — Client-side currency hex decoding
- `lib/xrpl/aggregate-depth.ts` — Server-side order book depth aggregation
- `lib/xrpl/normalize-offer.ts` — Normalize raw XRPL offers for display
- `lib/xrpl/order-book-levels.ts` — Build ask/bid `PricedLevel[]` from normalized offers
- `lib/xrpl/estimate-fill-combined.ts` — Interleaved CLOB + AMM fill estimation
- `lib/xrpl/amm-math.ts` — AMM constant-product curve math (marginal prices, costs)
- `lib/xrpl/trades.ts` — Trade history parsing + server-side in-memory cache
- `lib/xrpl/filled-orders.ts` — Parse user's own filled orders from transaction history
- `lib/xrpl/credentials.ts` — Credential type encoding/decoding
- `lib/assets.ts` — Well-known currency issuers per network (RLUSD, BBRL)
- `lib/rate-limit.ts` — Token-bucket rate limiter (implemented but **not currently wired** to any route)
- `lib/api.ts` — Shared API validation helpers + error response utilities
- `lib/ui/ui.ts` — Shared Tailwind class constants
- `lib/wallet-adapter/` — Strategy pattern for 5 wallet types (see Wallet Adapter section below)

### Wallet Adapter (`lib/wallet-adapter/`)

Strategy pattern supporting 5 wallet types behind a `WalletAdapter` interface. Seed wallets route mutations through API routes (server-side signing). Extension wallets build transactions client-side (`build-transactions.ts`) and pass to the extension for signing — the seed never leaves the browser. Extension SDKs are lazy-loaded via dynamic `import()`.

**Adding a new XRPL tx type** touches 7+ files: `types.ts` → `build-transactions.ts` → `seed-adapter.ts` → 4 extension adapters → `index.ts` → `use-wallet-adapter.tsx`. See `docs/learnings/integrations.md` for details.

### Hooks (`lib/hooks/`)

20 hooks covering state management, data fetching, trading, and wallet lifecycle:

- `use-app-state.tsx` — React Context for persisted state + contacts (wraps localStorage)
- `use-wallet-adapter.tsx` — Wallet adapter lifecycle, transaction dispatch, Xaman QR state
- `use-local-storage.ts` — localStorage with SSR safety and key-change sync
- `use-api-fetch.ts` — GET data fetching (returns `T[]`, not `T` — see gotcha below)
- `use-api-mutation.ts` — POST data mutations
- `use-balances.ts` — Account balance fetching
- `use-trust-lines.ts` — Trust line fetching
- `use-trust-line-validation.ts` — Transfer pre-validation (trust line + rippling check)
- `use-wallet-generation.ts` — Wallet generation with API call
- `use-trading-data.ts` — Aggregates order book, offers, trades, balances for trade page
- `use-fetch-market-data.ts` — Market data polling via `/api/dex/market-data`
- `use-amm-pool.ts` — AMM pool data fetching
- `use-domain-authorization.ts` — Permissioned domain credential check
- `use-domain-mode.ts` — Domain mode state (URL params + localStorage)
- `use-account-credentials.ts` — Account credential fetching
- `use-offer-expiration-timers.ts` — O(1) timer for nearest-expiring offer
- `use-poll-interval.ts` — Visibility-aware polling with in-flight guard
- `use-page-visible.ts` — Page visibility detection (pauses polling when tab is hidden)
- `use-qr-code.ts` — QR code generation (lazy-loads `qrcode` library)
- `use-trading-data-utils.ts` — Shared utilities for trading data hooks

## localStorage Keys

| Key                                  | Shape                                | Purpose              |
| ------------------------------------ | ------------------------------------ | -------------------- |
| `xrpl-dex-portal-network`            | `"devnet" \| "testnet" \| "mainnet"` | Selected network     |
| `xrpl-dex-portal-state-{network}`    | `{ wallet: WalletInfo \| null }`     | Per-network wallet   |
| `xrpl-dex-portal-contacts-{network}` | `Contact[]`                          | Per-network contacts |
| `xrpl-dex-portal-domain`             | `string` (64-char hex)               | Permissioned domain ID (**global**, not per-network) |
| `xrpl-dex-portal-domain-enabled`     | `"true" \| "false"`                  | Domain mode toggle (**global**, not per-network) |

## Gotchas

- **Next.js 16 async params**: Route handler params are `Promise`-based — must `await` them (e.g., `const { address } = await params`)
- **XRPL client singleton**: `lib/xrpl/client.ts` maintains one WebSocket connection per network. Don't instantiate new clients.
- **Default network is mainnet**: `lib/xrpl/networks.ts` defaults to mainnet. No faucet — wallet generation creates keypair only (balance = 0). Users must fund externally. Red "REAL FUNDS" warning shown in UI.
- **Currency encoding**: Standard codes are 3 chars. Non-standard (4-20 chars) get hex-encoded to 40-char uppercase. Use `encodeXrplCurrency()` / `decodeCurrency()`. **Credential type encoding is different** — raw hex without padding via `encodeCredentialType()`. Don't confuse the two.
- **Rate limiter exists but is not active**: `lib/rate-limit.ts` is implemented and tested but not imported by any API route. No rate limiting is currently applied.
- **`useApiFetch` returns `T[]`, not `T`**: The hook always returns an array. For single-object endpoints, wrap: `(json) => [json as unknown as T]` and unwrap with `data[0]`.
- **`resolveNetwork()` silently falls back to mainnet**: Passing an invalid network string does not produce an error — it defaults to mainnet. A typo could silently operate against real funds.
- **Single wallet model**: One wallet per network, not the multi-wallet issuer/recipient model from the source project.
- **CSP headers**: `next.config.ts` sets strict Content-Security-Policy (self-only for scripts, styles, connections; no iframes). If adding external resources (CDN, analytics, WebSocket URLs), update the CSP or requests will be silently blocked.
- **XRPL WebSocket not in CSP**: The `connect-src 'self'` CSP directive does not include the XRPL WebSocket URLs. This works because API routes (server-side) make the WebSocket connections, not the browser. If you move XRPL calls to the client, you must add the WSS URLs to `connect-src`.
- **Prettier before commit**: CI runs `prettier --check` on changed files vs main. Always run `pnpm format` on changed files before committing — don't wait for CI to catch it.
- **Order book buy/sell arrays**: XRPL `getOrderbook()` splits offers by `lsfSell` flag, not currency direction. Client re-categorizes via `buildAsks()`/`buildBids()`. Never trim server-side arrays independently.
- **Domain mode keys are global**: Unlike wallet/contact data, `xrpl-dex-portal-domain` and `xrpl-dex-portal-domain-enabled` are NOT per-network. Switching networks doesn't reset the domain filter.

## Deep-Dive Documentation

For comprehensive domain-specific documentation, see `docs/learnings/`:

- `docs/learnings/SYSTEM_OVERVIEW.md` — Cross-domain architecture overview, key workflows, documentation gaps
- `docs/learnings/structure.md` — Module layout, build system, CI/CD pipeline, dependencies
- `docs/learnings/api-surface.md` — All 21 endpoints with request/response models
- `docs/learnings/data-model.md` — ~22 TypeScript types, localStorage schema, XRPL data structures, currency encoding
- `docs/learnings/integrations.md` — 6 external services, wallet adapter system, XRPL client singleton
- `docs/learnings/processing-flows.md` — 11 business workflows traced end-to-end, polling architecture, business rules
- `docs/learnings/config-ops.md` — Configuration hierarchy, security headers, network config, local dev setup
- `docs/learnings/testing.md` — 37 unit tests + 3 E2E specs, mocking strategies, CI pipeline
