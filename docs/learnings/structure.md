<!-- scan-metadata
agent: Structure
commit: 54a7886
branch: main
date: 2026-02-26
-->

# Structure

## Project Overview

XRPL DEX Portal is a self-custodial, single-wallet trading portal for the XRP Ledger decentralized exchange. It is a Next.js 16 App Router application with React 19, TypeScript 5 (strict mode), and Tailwind CSS 4. The project uses a single-module layout with two top-level source directories: `app/` (pages, API routes, and page-scoped components) and `lib/` (shared logic, hooks, types, XRPL utilities, and wallet adapters). E2E tests live in `e2e/`.

There is no database, no auth system, and no server-side state. All user data (wallet, contacts, network selection) is persisted in the browser's localStorage. API routes are stateless -- the client sends the wallet seed with each mutation request, and the server-side route signs and submits the transaction to the XRPL network over a singleton WebSocket connection.

## Key Findings

1. **Wallet adapter abstraction with lazy loading.** The `lib/wallet-adapter/` directory implements a strategy pattern for five wallet types (seed, Crossmark, GemWallet, Xaman, MetaMask Snap). Extension adapters are dynamically imported via a registry (`ADAPTER_REGISTRY` in `lib/wallet-adapter/index.ts`) to avoid bundling all SDKs upfront. The seed adapter routes through internal API routes while extension adapters sign directly in the browser.

2. **`pnpm build` is the type-checker.** There is no standalone `tsc` or `tsc --noEmit` script. Type checking happens only during `next build`. This means type errors surface only at build time or through IDE integration -- there is no fast CI-only type-check step.

3. **CSP restricts connect-src to 'self'.** The `next.config.ts` sets `connect-src 'self'` in the Content-Security-Policy header. XRPL WebSocket connections work because they happen server-side in API routes, not from the browser. Moving any XRPL calls client-side would silently fail without updating the CSP.

4. **CI Prettier check runs only on changed files in PRs.** The `prettier` CI job uses `git diff --name-only --diff-filter=ACMR` against the base branch, limited to `head -200` files. It only runs on `pull_request` events, not on pushes to main. This means main itself is not continuously format-checked.

5. **E2E tests hit real XRPL testnet with generated wallets.** The Playwright setup project (`e2e/global-setup.ts`) generates a testnet wallet, funds it via faucet, creates an RLUSD trust line, and saves browser `storageState` to `.auth/wallet.json`. Dependent test projects (trade-page, transact-page) load this state. The 120-second timeout for setup reflects real network latency.

6. **E2E tests are non-blocking in CI.** The `e2e` job has `continue-on-error: true`, so testnet flakiness does not block merges. Reports are uploaded as artifacts with 7-day retention.

7. **`packageManager` field pins pnpm.** `package.json` specifies `"packageManager": "pnpm@10.28.2"` enabling Corepack to enforce the exact pnpm version. This is the authoritative pnpm version -- `mise.toml` only says `pnpm = "latest"` as a fallback.

## Modules

### `app/` -- Pages and API Routes

- **Location:** `app/`
- **Entry point:** `app/layout.tsx` (root layout wrapping all pages in `Providers` + `NavBar`)
- **Purpose:** Next.js App Router pages and server-side API route handlers
- **Structure:**
  - `app/page.tsx` -- Root `/` route, client-side redirect to `/setup`
  - `app/setup/` -- Wallet generation/import, trust line management, credential management, data export/import
  - `app/trade/` -- DEX trading: order book, trade form, currency pair selector, domain selector, AMM pool panel, orders sheet
  - `app/transact/` -- Contacts manager, send payments, QR code display
  - `app/components/` -- Shared components (providers, nav-bar, balance-display, modal-shell, explorer-link, loading-screen, network-selector, custom-select, empty-wallets, xaman-signing-modal)
  - `app/api/` -- 18 API route files across accounts, credentials, dex, transfers, and AMM endpoints
- **Key dependencies:** `lib/hooks/use-app-state.tsx`, `lib/hooks/use-wallet-adapter.tsx`, `lib/ui/ui.ts`
- **Pattern:** Each page is `"use client"`, gates on `hydrated` from `useAppState()`, and renders `<LoadingScreen />` until localStorage is read. Page-scoped components live in `{page}/components/`.

### `lib/` -- Shared Logic

- **Location:** `lib/`
- **Purpose:** All shared types, hooks, XRPL utilities, wallet adapters, API helpers, and UI constants
- **Sub-modules:**
  - `lib/types.ts` -- Core domain types: `WalletInfo`, `PersistedState`, `Contact`, `BalanceEntry`, `OrderBookEntry`, `AmmPoolInfo`
  - `lib/api.ts` -- Shared request validation, wallet derivation, transaction submission, and error response helpers used by all API routes
  - `lib/rate-limit.ts` -- In-memory token-bucket rate limiter (designed for Vercel Edge Runtime persistence)
  - `lib/assets.ts` -- Well-known currency codes and issuer addresses per network (XRP, RLUSD, BBRL)
  - `lib/hooks/` -- 20 React hooks covering app state, data fetching, trading data aggregation, wallet adapter, balances, trust lines, domain authorization, polling, and page visibility
  - `lib/xrpl/` -- 25 files for XRPL protocol logic: client singleton, network config, currency encoding, order book aggregation, offer normalization, trade parsing, filled order detection, AMM math, credential handling, and deduplication
  - `lib/wallet-adapter/` -- Adapter pattern for 5 wallet types: `types.ts` (interface), `seed-adapter.ts`, `crossmark-adapter.ts`, `gemwallet-adapter.ts`, `xaman-adapter.ts`, `metamask-snap-adapter.ts`, `build-transactions.ts` (shared tx builders for extension adapters), `index.ts` (registry + lazy loader)
  - `lib/ui/` -- Shared Tailwind class constants (`ui.ts`) and time formatting (`format-time.ts`)
  - `lib/validation/` -- Destination tag validation
  - `lib/wallet-ui.ts` -- Wallet display name mapping

### `e2e/` -- End-to-End Tests

- **Location:** `e2e/`
- **Entry point:** `playwright.config.ts` (root-level)
- **Purpose:** Playwright E2E smoke tests against XRPL testnet
- **Structure:** `global-setup.ts` (wallet setup project), `setup.spec.ts`, `trade.spec.ts`, `transact.spec.ts`, `helpers/custom-select.ts`
- **Pattern:** Setup project generates a funded wallet and saves `storageState`; dependent projects load it. Four Playwright projects: `setup`, `setup-page`, `trade-page`, `transact-page`.

## Build System

- **Package manager:** pnpm 10.28.2 (pinned via `packageManager` in `package.json`, also in `mise.toml`)
- **Node version:** 22 (`.node-version` and `mise.toml`)
- **Build tool:** Next.js 16 (`next build`)

### Commands

| Command | Purpose |
|---------|---------|
| `pnpm dev` | Start Next.js dev server on port 3000 |
| `pnpm build` | Production build (also serves as the only type-check) |
| `pnpm start` | Serve production build |
| `pnpm lint` | Run ESLint (flat config v9) |
| `pnpm test` | Run Vitest once (`vitest run`) |
| `pnpm test:watch` | Vitest in watch mode |
| `pnpm e2e` | Playwright E2E tests |
| `pnpm e2e:ui` | Playwright interactive UI mode |
| `pnpm e2e:headed` | Playwright with visible browser |
| `pnpm e2e:report` | View Playwright HTML report |
| `pnpm format` | Prettier auto-fix all files |
| `pnpm format:check` | Prettier check all files |

### TypeScript Configuration

- `tsconfig.json`: strict mode, target ES2017, module esnext, bundler moduleResolution
- Path alias: `@/*` maps to `./*` (repo root)
- `jsx: "react-jsx"` (no React import needed)
- No separate `tsconfig.test.json` -- Vitest uses its own config with the same path alias

## Dependencies

### Defining Dependencies

| Package | Role |
|---------|------|
| `xrpl` | XRPL protocol client -- WebSocket connection, transaction building, wallet operations |
| `bignumber.js` | Arbitrary-precision decimal arithmetic for all financial/trading calculations |
| `next` (16.x) | Application framework -- App Router, API routes, server-side rendering |
| `react` / `react-dom` (19.x) | UI rendering |
| `@crossmarkio/sdk`, `@gemwallet/api`, `xumm` | Extension wallet SDKs (lazy-loaded per adapter) |
| `qrcode` | QR code generation for wallet address display |

### Dev Dependencies

| Package | Role |
|---------|------|
| `vitest` | Unit test runner (jsdom environment, globals mode) |
| `@playwright/test` | E2E test framework |
| `@testing-library/react` + `jest-dom` | React component testing utilities |
| `tailwindcss` + `@tailwindcss/postcss` | CSS framework via PostCSS plugin |
| `eslint` + `eslint-config-next` + `eslint-config-prettier` | Linting with Next.js rules and Prettier compatibility |
| `prettier` | Code formatting |
| `typescript` | Type checking (via `next build`) |
| `jsdom` | Browser environment for Vitest |

## CI/CD Pipeline

Single workflow file: `.github/workflows/ci.yml`

**Triggers:** Push to `main` (ignoring `*.md`), pull requests (ignoring `*.md`), manual `workflow_dispatch`.

**Concurrency:** Group by workflow + ref, cancel in-progress runs.

| Job | Trigger | Timeout | Purpose |
|-----|---------|---------|---------|
| `lint` | All | 5 min | ESLint check |
| `build` | All | 5 min | `next build` (type-check + production build). Caches `.next/cache` keyed on lockfile + source hashes. |
| `unit-tests` | All | 5 min | `vitest run` |
| `prettier` | PRs only | 5 min | Checks formatting of changed `.ts/.tsx/.js/.mjs/.json/.css` files against base branch (up to 200 files) |
| `dependency-review` | PRs only | 5 min | `actions/dependency-review-action` for supply chain security |
| `e2e` | All | 15 min | Playwright tests with Chromium. Caches Playwright browsers. `continue-on-error: true` (non-blocking). Uploads report as artifact (7-day retention). |

All jobs use `pnpm/action-setup@v4` + `actions/setup-node@v6` with `.node-version` file for Node version. All use `pnpm install --frozen-lockfile`.

**No deployment pipeline exists.** There are no deployment scripts, Docker files, or deployment-related configuration. Deployment is outside this repository's scope (likely handled externally, e.g., Vercel auto-deploy based on the Next.js framework).

## Deployment

No Docker setup. No `Dockerfile`, no `docker-compose.yml`, no deployment scripts in the repository.

The project is structured for Vercel deployment (Next.js framework, in-memory rate limiter with Vercel Edge Runtime comments, `next.config.ts` with standard Vercel-compatible config). The `.gitignore` includes a `.vercel` entry, confirming Vercel is the intended hosting platform.

## Scripts & Utilities

There is no `scripts/` directory. All project commands are defined in `package.json` scripts and documented above in the Build System section.

| Utility File | Purpose |
|-------------|---------|
| `e2e/helpers/custom-select.ts` | Helper for interacting with custom dropdown components in Playwright tests |

## Gotchas

1. **No standalone type-check command.** `pnpm build` is the only way to surface TypeScript errors. There is no `tsc --noEmit` script. During development, you rely entirely on IDE type-checking. CI catches type errors only via the `build` job.

2. **Seed is sent in request bodies.** For seed-based wallets, the wallet seed travels over the network to API routes for transaction signing. This is by design (self-custodial, no sessions) but means the internal Next.js server sees the raw seed. Extension wallet adapters avoid this by signing client-side.

3. **Rate limiter is per-instance, not distributed.** The token-bucket in `lib/rate-limit.ts` operates in-memory. On Vercel, this persists within a single serverless/edge isolate but is not shared across regions or instances. Under high load with multiple instances, rate limiting is less effective.

4. **`.local/` directory is gitignored.** The `.gitignore` pattern `.local*` catches the `.local/` directory, which contains local planning documents. Files placed there will not be committed.

5. **`app/page.tsx` is a client-side redirect.** The root `/` route doesn't use Next.js `redirect()` -- it's a `"use client"` component that calls `router.replace("/setup")` in a `useEffect`. This means SSR returns an empty page, and the redirect only happens after client-side hydration.

6. **Legacy wallet migration.** `use-app-state.tsx` silently migrates wallets stored without a `type` field (pre-wallet-adapter era) by defaulting to `type: "seed"`. This is a runtime migration in the state provider, not a localStorage migration script.

7. **E2E setup has a 120-second timeout.** The global setup spec allocates 120 seconds because it generates a wallet via the XRPL testnet faucet and creates a trust line -- both requiring real network round-trips that can be slow.

8. **Prettier ignores lockfile.** `.prettierignore` excludes `pnpm-lock.yaml`, `.next/`, `out/`, `build/`, `node_modules/`, `test-results/`, `playwright-report/`, and `.auth/`.

## Cross-references
- API endpoint details: `docs/learnings/api-surface.md` (all 21 handlers with request/response models)
- Configuration files: `docs/learnings/config-ops.md` (TypeScript, ESLint, Prettier, Playwright configs)
- Test infrastructure: `docs/learnings/testing.md` (Vitest + Playwright setup, CI test pipeline)
- Wallet adapter architecture: `docs/learnings/integrations.md` (strategy pattern, lazy loading, 5 wallet types)

## Scan Limitations

- **No deployment configuration was found.** The repository has no Dockerfile, deployment scripts, or Vercel configuration files (beyond the `.vercel` gitignore entry). The actual deployment setup may live in Vercel's dashboard or a separate CI system.
- **`.claude/settings.local.json` was not read** as it may contain sensitive or user-specific Claude Code settings.
- **`.local/` directory contents were not explored** as they are gitignored local planning files.
- **Individual extension wallet adapter implementations** (Crossmark, GemWallet, Xaman, MetaMask Snap) were not read in detail -- only the interface, registry, and seed adapter were examined. Their internal structure follows the same `WalletAdapter` interface pattern.
