<!-- scan-metadata
commit: 54a7886
branch: main
date: 2026-02-26
dimensions: structure, api-surface, data-model, integrations, processing-flows, config-ops, testing
-->

# System Overview

## Project Summary

The XRPL DEX Portal is a self-custodial, single-wallet trading interface for the XRP Ledger decentralized exchange. It is a Next.js 16 App Router application (React 19, TypeScript 5 strict) that runs entirely in the browser — no database, no user accounts, no server-side state. All persistent data (wallet, contacts, network selection) lives in localStorage, and every API route is stateless. The wallet seed is sent from the client on each mutation request; extension wallets (Crossmark, GemWallet, Xaman, MetaMask Snap) sign transactions client-side without the seed ever leaving the browser.

The architecture splits cleanly between client-side UI (`app/`) and shared logic (`lib/`). The 18 API route files (21 HTTP handlers) serve as a thin proxy layer: they receive parameters from the client, connect to the XRPL network via a server-side singleton WebSocket client, submit transactions or query ledger data, and return results. The CSP header restricts browser connections to `'self'` only — all XRPL WebSocket traffic is server-side by design. Financial arithmetic uses `bignumber.js` throughout; native floats are never used for currency math.

The trading engine includes a sophisticated client-side fill estimation system that interleaves CLOB order book levels with AMM constant-product curve calculations, always consuming from whichever source offers a better price. The app supports permissioned DEX domains with credential-based authorization, and maintains a wallet adapter abstraction supporting 5 wallet types with lazy-loaded extension SDKs.

## Architecture Overview

The system has three layers: browser UI (React pages + components), Next.js API routes (stateless proxy), and the XRPL network (authoritative ledger).

```
┌─────────────────────────────────────────────────────────────────┐
│  Browser (Client)                                               │
│                                                                 │
│  ┌──────────┐  ┌──────────┐  ┌───────────┐                     │
│  │  /setup   │  │  /trade   │  │ /transact  │  (React 19 pages) │
│  └────┬─────┘  └────┬─────┘  └─────┬─────┘                     │
│       │              │              │                            │
│  ┌────┴──────────────┴──────────────┴─────┐                     │
│  │  AppStateProvider + WalletAdapterProvider│  (React Context)   │
│  └────┬──────────────┬────────────────────┘                     │
│       │              │                                          │
│  ┌────┴────┐    ┌────┴──────────────┐                           │
│  │  Hooks   │    │  Wallet Adapters   │                          │
│  │ (lib/    │    │ (lib/wallet-       │                          │
│  │  hooks/) │    │  adapter/)         │                          │
│  └────┬────┘    └──┬──────────┬─────┘                           │
│       │            │          │                                  │
│  fetch("/api/...")  │     Extension SDKs                         │
│       │            │     (client-side signing)                   │
│       │            │          │                                  │
│  ┌────┴────────────┴┐    ┌───┴──────────────┐                   │
│  │  localStorage     │    │  Browser Extensions│                  │
│  │  (wallet, contacts│    │  (Crossmark,       │                  │
│  │   network, domain)│    │   GemWallet,       │                  │
│  └──────────────────┘    │   MetaMask Snap)   │                  │
│                          └──────────────────┘                   │
└─────────────────────────┬───────────────────────────────────────┘
                          │ HTTP (seed in body for mutations)
┌─────────────────────────┴───────────────────────────────────────┐
│  Next.js API Routes (Server)                                     │
│                                                                  │
│  ┌──────────────────────────────────────────────────────┐        │
│  │  app/api/ — 18 route files, 21 handlers              │        │
│  │  (accounts, credentials, dex, transfers, amm)        │        │
│  └────────────────────────┬─────────────────────────────┘        │
│                           │                                      │
│  ┌────────────────────────┴─────────────────────────────┐        │
│  │  lib/xrpl/client.ts — Singleton WebSocket Client      │        │
│  │  lib/api.ts — Validation + Error Handling             │        │
│  │  lib/xrpl/ — Protocol logic (trades, offers, AMM)    │        │
│  └────────────────────────┬─────────────────────────────┘        │
└───────────────────────────┬──────────────────────────────────────┘
                            │ WebSocket (wss://)
┌───────────────────────────┴──────────────────────────────────────┐
│  XRPL Network (Ledger)                                            │
│  mainnet: wss://s1.ripple.com                                     │
│  testnet: wss://s.altnet.rippletest.net:51233                     │
│  devnet:  wss://s.devnet.rippletest.net:51233                     │
└──────────────────────────────────────────────────────────────────┘
```

## Module Dependency Graph

```
┌──────────────────────────────────────────────────────────┐
│                    app/ (Pages + API Routes)               │
│                                                            │
│  ┌─────────┐  ┌─────────┐  ┌──────────┐  ┌────────────┐  │
│  │  /setup  │  │  /trade  │  │ /transact │  │ app/api/** │  │
│  └────┬────┘  └────┬────┘  └─────┬────┘  └──────┬─────┘  │
└───────┼────────────┼────────────┼───────────────┼────────┘
        │            │            │               │
        ▼            ▼            ▼               ▼
┌──────────────────────────────────────────────────────────┐
│                     lib/ (Shared Logic)                    │
│                                                            │
│  ┌─────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │ lib/hooks/   │  │ lib/xrpl/     │  │ lib/wallet-      │  │
│  │ (20 hooks)   │──▶│ (25 files)    │  │ adapter/ (8 files)│ │
│  │              │  │               │  │                  │  │
│  │ State mgmt,  │  │ Client,       │  │ Strategy pattern │  │
│  │ data fetch,  │  │ protocol,     │  │ for 5 wallet     │  │
│  │ trading data │  │ AMM math,     │  │ types            │  │
│  └──────┬──────┘  │ normalization │  └────────┬─────────┘  │
│         │         └──────────────┘            │            │
│         ▼                                     ▼            │
│  ┌──────────────┐  ┌──────────┐  ┌──────────────────────┐  │
│  │ lib/types.ts  │  │ lib/api.ts│  │ lib/assets.ts        │  │
│  │ lib/ui/       │  │          │  │ lib/rate-limit.ts    │  │
│  │ lib/validation│  │          │  │ lib/wallet-ui.ts     │  │
│  └──────────────┘  └──────────┘  └──────────────────────┘  │
└──────────────────────────────────────────────────────────┘
```

## Cross-Cutting Patterns

### Authentication (or Lack Thereof)
There is no session/token auth. Seed wallets send the raw seed in every mutation request body. Extension wallets sign client-side and never expose the seed. The `requireWallet()` helper validates that a seed-derived address matches an expected address to prevent spoofing.

### Error Handling
All API routes use `apiErrorResponse()` from `lib/api.ts`, which returns the real error in development but a generic fallback in production. Transaction failures map XRPL engine result codes to friendly messages via `lib/xrpl/transaction-errors.ts` (9 codes mapped). Client-side, `useApiFetch` and `useApiMutation` set error state and callers handle it in the UI.

### Validation
Imperative, composable validators in `lib/api.ts`: `validateRequired()`, `validateAddress()`, `validatePositiveAmount()`, `validateDexAmount()`, `validateCurrencyPair()`, `validateCredentialType()`. Each returns `null` on success or a 400 Response on failure. Routes chain validators with early-return.

### Currency Encoding
Two distinct systems: `encodeXrplCurrency()` (40-char zero-padded hex for non-standard codes) vs `encodeCredentialType()` (raw hex without padding). Confusing these produces silent data corruption. Client-side code has `encodeCredentialTypeClient()` using `TextEncoder` instead of `Buffer`.

### Financial Arithmetic
All currency math uses `bignumber.js`. Trade prices use 6 significant digits via `toPrecision(6)`. XRP amounts convert between drops (on-chain) and human-readable values at the API boundary. AMM math uses the constant-product formula with fees on the input asset.

### Data Freshness
Multi-layered approach: 3-second polling for market data (paused when tab hidden via `usePageVisible`), reactive fill detection (detects user's own trades and re-fetches offers), O(1) offer expiration timers, and manual refresh via `refreshKey` pattern after mutations.

### Naming Conventions
- Pages: `"use client"` directive, gate on `hydrated`, render `<LoadingScreen />` until ready
- API routes: `app/api/{resource}/route.ts`, export `GET`/`POST` functions
- Hooks: `use-{feature}.ts` in `lib/hooks/`
- XRPL utilities: `lib/xrpl/{concern}.ts`
- Wallet adapters: `lib/wallet-adapter/{provider}-adapter.ts`
- Tests: `.test.ts` for unit tests alongside source, `.spec.ts` for E2E in `e2e/`

## Key Workflows End-to-End

### 1. Place a DEX Order (Most Complex Flow)
User fills trade form → `TradeForm.handleSubmit()` validates with BigNumber → builds `takerGets`/`takerPays` → resolves offer flags → **Seed path**: POST to `/api/dex/offers` → API validates with `validateDexAmount()` → converts via `toXrplAmount()` → `submitAndWait()` via singleton client → XRPL ledger. **Extension path**: `buildOfferCreateTx()` client-side → extension signs → submitted directly to XRPL. Both return `TxResult { hash, success, resultCode }`.
→ See `docs/learnings/processing-flows.md` §6, `docs/learnings/api-surface.md` §DEX, `docs/learnings/integrations.md` §Wallet Adapter System

### 2. Fill Estimation (Client-Side Only)
User enters amount → `useMemo` in TradeForm → `buildAsks()`/`buildBids()` re-categorize offers by currency (not by XRPL `lsfSell` flag) → compute mid price → `estimateFillCombined()` interleaves CLOB levels and AMM curve, consuming from better-priced source at each step → returns `{ avgPrice, slippage, clobFilled, ammFilled }` → UI shows breakdown.
→ See `docs/learnings/processing-flows.md` §10, `docs/learnings/data-model.md` §EstimateFillResult

### 3. Market Data Polling
Page load → `useTradingData()` orchestrates → `useFetchMarketData()` calls `/api/dex/market-data` → server fetches order book + trades (independent try/catch for partial failure) → normalized via `normalizeOffer()` + `aggregateDepth()` → trades merged with server-side in-memory cache → `usePollInterval` re-fetches every 3s when tab visible → `detectNewOwnTrades()` triggers offer re-fetch on fills.
→ See `docs/learnings/processing-flows.md` §9 + §Polling, `docs/learnings/integrations.md` §XRPL Network

### 4. Wallet Connection (Extension)
User clicks wallet button → `loadExtensionAdapter(type)` dynamically imports SDK → `adapter.isAvailable()` checks extension → `adapter.connect(network)` gets address/publicKey → stored in localStorage (no seed) → `WalletAdapterProvider` manages lifecycle, auto-disconnects on network switch, detects stale sessions on reload.
→ See `docs/learnings/processing-flows.md` §3, `docs/learnings/integrations.md` §Wallet Adapter System

### 5. Trust Line Validation for Transfers
User selects issued currency → `useTrustLineValidation()` fetches recipient trust lines → checks for matching currency/issuer (with hex decoding) → if trust line exists, fetches issuer account info and checks `DefaultRipple` flag → blocks submission if no trust line or rippling disabled.
→ See `docs/learnings/processing-flows.md` §8, `docs/learnings/data-model.md` §TrustLine

## Critical Path to Productivity

1. **CLAUDE.md** — Project overview, stack, commands, architecture, gotchas. Start here.
2. **`lib/types.ts`** — Core domain types (`WalletInfo`, `PersistedState`, `Contact`, `BalanceEntry`, `OrderBookEntry`). Everything else references these.
3. **`lib/hooks/use-app-state.tsx`** — How client state flows: localStorage → React Context → components. Per-network isolation, hydration gating, legacy wallet migration.
4. **`lib/wallet-adapter/types.ts`** — The `WalletAdapter` interface that all 5 wallet types implement. Understanding this unlocks the dual-path mutation pattern.
5. **`app/trade/page.tsx`** + **`app/trade/components/trade-form.tsx`** — The most complex page. Shows how trading data is orchestrated, how fills are estimated, and how orders are placed.
6. **`lib/xrpl/client.ts`** + **`lib/xrpl/networks.ts`** — Singleton WebSocket client, network configs, security trust model. Critical for understanding server-side XRPL access.
7. **`docs/learnings/processing-flows.md`** — All 11 business workflows traced end-to-end with code references.
8. **`docs/learnings/api-surface.md`** — Complete endpoint reference with request/response models.

## Documentation Gaps

### Critical
1. **Wallet adapter pattern undocumented in CLAUDE.md.** The 5-wallet-type adapter system with lazy loading and dual-path signing is a fundamental architectural pattern, but CLAUDE.md doesn't mention it. A developer adding a new transaction type needs to update 7+ files (see MEMORY.md "Wallet Adapter Pattern"). **Where**: CLAUDE.md Architecture section. **Suggested**: Add a "Wallet Adapter" subsection explaining the pattern and referencing `lib/wallet-adapter/`.

2. **No `.env.example` file.** `NEXT_PUBLIC_XUMM_API_KEY` is the only env var but it's documented nowhere except in adapter code comments. **Where**: Project root `.env.example`. **Suggested**: Create with the single var and a comment.

### Medium
3. **Permissioned DEX / domain mode not documented in CLAUDE.md.** The domain selector, `useDomainAuthorization`, domain-aware order book fetching, and hybrid offers are significant features with no mention. **Where**: CLAUDE.md Architecture section + Gotchas. **Suggested**: Add a "Permissioned DEX" subsection.

4. **AMM integration not documented in CLAUDE.md.** The AMM pool panel, combined fill estimation, and `/api/amm/info` endpoint exist but aren't mentioned. **Where**: CLAUDE.md Architecture section. **Suggested**: Add AMM to the API routes table and mention the interleaved fill estimation.

5. **No health check endpoint.** No `/api/health` route exists for uptime monitoring. **Where**: `app/api/health/route.ts`. **Suggested**: Simple endpoint returning 200 with XRPL client connection status.

### Low
6. **Missing HSTS, Referrer-Policy, Permissions-Policy headers.** CSP is well-configured but these additional security headers are absent. **Where**: `next.config.ts` headers config.

7. **No test coverage tooling.** No coverage reporter, threshold, or CI enforcement configured. **Where**: `vitest.config.ts`. **Suggested**: Add `coverage` config with reasonable thresholds.

8. **`@testing-library/jest-dom` appears unused.** Listed as devDependency but no test imports it or configures its matchers. **Where**: `package.json`. **Suggested**: Remove if truly unused.
