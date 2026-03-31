<!-- scan-metadata
agent: Config & Ops
commit: 54a7886
branch: main
date: 2026-02-26
-->

# Configuration & Operations

## Overview

The XRPL DEX Portal is a client-side-only Next.js application with no database, no Docker, no infrastructure-as-code, and no deployment platform configuration checked in. All persistent state lives in the browser's localStorage. Configuration is minimal by design — there are no environment profiles, no feature flags, and only one optional environment variable (`NEXT_PUBLIC_XUMM_API_KEY` for the Xaman wallet adapter). Security is enforced through strict CSP headers in `next.config.ts` and all XRPL WebSocket connections happen server-side in API routes, not in the browser.

## Key Findings

1. **Rate limiter is defined and tested but never wired up.** `lib/rate-limit.ts` implements a token-bucket rate limiter and has unit tests in `lib/__tests__/rate-limit.test.ts`, but no API route imports or calls it. The CLAUDE.md documentation claims "Rate limited via token-bucket" and "Default: 20 requests/second, burst of 5" — this is aspirational, not actual.

2. **No `.env` file exists, no `.env.example` exists.** The only environment variable referenced in application code is `NEXT_PUBLIC_XUMM_API_KEY` (used by `lib/wallet-adapter/xaman-adapter.ts`). `process.env.NODE_ENV` is used in `lib/api.ts` for error message verbosity, and `process.env.CI` in `playwright.config.ts`. There is no `.env.example` to document what variables are expected.

3. **CSP `connect-src` is `'self'` only — works because XRPL WebSocket calls are server-side.** The browser never opens WebSocket connections to XRPL nodes directly. All ledger queries and transaction submissions go through Next.js API routes (`app/api/`), which use a server-side singleton client (`lib/xrpl/client.ts`). Moving any XRPL calls to client-side code would silently fail due to CSP blocking.

4. **Default network is mainnet with real funds.** `lib/xrpl/networks.ts` sets `DEFAULT_NETWORK = "mainnet"`. Mainnet has no faucet (`faucet: null`), so wallet generation only creates a keypair — users must fund externally. This is a deliberate design choice with UI warnings, but it means a developer who runs the app and generates a wallet on the default network gets an unfunded account.

5. **E2E tests are non-blocking in CI.** The `e2e` job in `.github/workflows/ci.yml` has `continue-on-error: true`, meaning E2E failures do not fail the CI pipeline. This makes sense given they hit XRPL testnet (real network calls with inherent flakiness), but means E2E regressions can merge silently.

6. **Wallet seeds are sent in every mutation request body.** There are no sessions, tokens, or auth. Every POST request includes `{ seed, network, ... }` and the server derives the wallet from the seed on each call. This is the explicit trust model — the client holds all secrets.

7. **XRPL network URLs are hardcoded security-critical config.** `lib/xrpl/networks.ts` contains an explicit trust model comment warning that compromising these URLs would allow transaction interception. There is no mechanism to override them at runtime via environment variables.

## Configuration Hierarchy

Configuration is flat — there is no layered precedence system. Each config file serves a single purpose:

| File | Purpose |
|------|---------|
| `next.config.ts` | Security headers (CSP, X-Frame-Options, X-Content-Type-Options) |
| `tsconfig.json` | TypeScript compiler options, path alias `@/*` |
| `eslint.config.mjs` | ESLint v9 flat config with Next.js core-web-vitals + Prettier compat |
| `.prettierrc.json` | Prettier formatting rules |
| `.prettierignore` | Excludes build artifacts from Prettier |
| `postcss.config.mjs` | Tailwind CSS v4 PostCSS plugin |
| `vitest.config.ts` | Unit test config (jsdom, globals, path alias) |
| `playwright.config.ts` | E2E test config (projects, timeouts, web server) |
| `.node-version` | Node 22 |
| `mise.toml` | Node 22 + latest pnpm (for mise users) |
| `package.json` | Scripts, pinned `packageManager: pnpm@10.28.2` |
| `.gitignore` | Standard Next.js ignores + `.env*`, `.local*`, `.auth/`, Playwright artifacts |

There are no environment-specific config files (no `next.config.production.ts`, no per-env `.env` files).

## Environment Profiles

| Profile | Purpose | Key Differences |
|---------|---------|-----------------|
| devnet | XRPL development network | WSS: `s.devnet.rippletest.net:51233`, faucet available, RLUSD issuer: `rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV` |
| testnet | XRPL test network | WSS: `s.altnet.rippletest.net:51233`, faucet available, RLUSD issuer: `rQhWct2fv4Vc4KRjRgMrxa8xPN9Zx9iLKV` |
| mainnet | XRPL production network (default) | WSS: `s1.ripple.com`, no faucet, RLUSD issuer: `rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De`, BBRL issuer: `rH5CJsqvNqZGxrMyGaqLEoMWRYcVTAPZMt` |

Network selection is a client-side localStorage value (`xrpl-dex-portal-network`). All state (wallet, contacts) is namespaced per network in localStorage. The `resolveNetwork()` function falls back to mainnet for unknown values with a `console.debug` warning.

## Key Configuration Properties

### TypeScript

- **Target**: ES2017
- **Strict mode**: enabled
- **Path alias**: `@/*` maps to repo root (`./`)
- **Module resolution**: `bundler` (Next.js standard)
- **JSX**: `react-jsx` (React 19 automatic runtime)
- **Incremental builds**: enabled
- **Next.js plugin**: registered in `compilerOptions.plugins`

### Prettier

- Semicolons: yes
- Single quotes: no (double quotes)
- Tab width: 2
- Print width: 100
- Trailing commas: all

### ESLint

Flat config (v9) layering: `eslint-config-next/core-web-vitals` + `eslint-config-next/typescript` + `eslint-config-prettier` (disables conflicting rules). Custom ignores for `.next/`, `out/`, `build/`, `next-env.d.ts`.

### Vitest

- Environment: jsdom
- Globals: enabled (no explicit imports for `describe`, `it`, `expect`)
- Pattern: `**/*.test.{ts,tsx}`
- Path alias: mirrors `tsconfig.json`'s `@/*`

### Playwright

- Test directory: `e2e/`
- Parallel: fully parallel
- Retries: 2
- Test timeout: 60s, expect timeout: 15s
- Traces: on first retry only
- Screenshots: on failure only
- Web server: `pnpm dev` on port 3000, reuses existing server unless `CI=true`
- Projects: `setup` (generates testnet wallet + RLUSD trust line) -> `trade-page` and `transact-page` (depend on setup, load `.auth/wallet.json` storage state). `setup-page` runs independently.

### API Limits (from `lib/xrpl/constants.ts`)

- Default account offers limit: 200
- Max API limit: 400
- Default transaction limit: 20
- Trades fetch multiplier: 5x (over-fetches to compensate for non-matching transactions)
- Default trust line limit: `"1000000"`

### UI Constants (from `lib/ui/ui.ts`)

- Success message auto-clear: 2000ms
- Reusable Tailwind class constants for inputs, labels, buttons (primary/secondary/danger), cards, errors, success banners

## Security Configuration

### CSP Headers (`next.config.ts`)

Applied to all routes via `/:path*`:

| Directive | Value | Notes |
|-----------|-------|-------|
| `default-src` | `'self'` | |
| `script-src` | `'self' 'unsafe-inline'` | `unsafe-inline` required for Next.js |
| `style-src` | `'self' 'unsafe-inline'` | `unsafe-inline` required for Tailwind |
| `img-src` | `'self' data:` | Allows data URIs (e.g., QR codes) |
| `font-src` | `'self'` | Geist fonts loaded from Google via Next.js font optimization (self-hosted) |
| `connect-src` | `'self'` | No external WebSocket/API URLs — all XRPL calls are server-side |
| `frame-ancestors` | `'none'` | Prevents embedding in iframes |

### Additional Security Headers

- `X-Frame-Options: DENY` — clickjacking protection (redundant with `frame-ancestors 'none'` but provides legacy browser coverage)
- `X-Content-Type-Options: nosniff` — prevents MIME-type sniffing

### Missing Headers

- No `Strict-Transport-Security` (HSTS) — would need to be set by the deployment platform or added to `next.config.ts`
- No `Referrer-Policy`
- No `Permissions-Policy`

### Error Message Sanitization

`lib/api.ts` `apiErrorResponse()` returns the actual error message in non-production environments but uses a generic `fallbackMessage` in production (`process.env.NODE_ENV === "production"`). This prevents leaking internal error details in production.

### Seed Handling

Wallet seeds are never stored server-side. They're sent per-request from the client and used only to derive a `Wallet` object for transaction signing. The `requireWallet()` helper optionally verifies the seed matches an expected address to prevent address-spoofing attacks.

## Network Configuration

Defined in `lib/xrpl/networks.ts`:

- **Singleton client pattern**: `lib/xrpl/client.ts` maintains exactly one XRPL WebSocket client. Switching networks disconnects the old client and creates a new one. The client auto-reconnects if the connection drops.
- **Explorer URLs**: testnet/devnet use `xrpl.org` subdomains, mainnet uses `livenet.xrpl.org`
- **Well-known currencies** (`lib/assets.ts`): RLUSD is known across all three networks. BBRL is mainnet-only. Each maps a currency code to its issuer address per network.
- **Faucet**: Available on testnet and devnet via Ripple-hosted HTTP endpoints. Not available on mainnet.

## Local Development Setup

Prerequisites:
- Node 22 (enforced via `.node-version` and `mise.toml`)
- pnpm (pinned to 10.28.2 in `package.json` `packageManager` field)

Steps:
1. `pnpm install`
2. `pnpm dev` (starts Next.js dev server on `http://localhost:3000`)

Optional:
- Set `NEXT_PUBLIC_XUMM_API_KEY` environment variable to enable Xaman (Xumm) wallet adapter. Without it, Xaman wallet option reports "not available".
- No other environment variables are required.

No database, no Docker, no external services required for basic operation. The app connects to public XRPL nodes over WebSocket (server-side).

## Gotchas

1. **Rate limiter is dead code.** `lib/rate-limit.ts` and its test exist, and CLAUDE.md documents rate limiting as active ("Default: 20 requests/second, burst of 5"), but no API route actually calls `rateLimit()`. The app has no rate limiting in practice.

2. **No `.env.example`.** The only env var (`NEXT_PUBLIC_XUMM_API_KEY`) is documented only in code comments within `lib/wallet-adapter/xaman-adapter.ts`. A new developer would not know this exists without reading the adapter code.

3. **Prettier CI check runs on PRs only.** The `prettier` job in CI has `if: github.event_name == 'pull_request'`, so pushes directly to `main` skip formatting checks. The `format:check` script in `package.json` checks all files, but CI only checks files changed vs the base branch using `git diff --name-only`.

4. **E2E tests are advisory.** `continue-on-error: true` means the CI pipeline succeeds even when E2E tests fail. The tests hit live XRPL testnet infrastructure, making them inherently flaky.

5. **`unsafe-inline` in CSP.** Both `script-src` and `style-src` include `'unsafe-inline'`, which weakens CSP protection against XSS. This is a common trade-off with Next.js + Tailwind but worth noting.

6. **Dependabot groups PRs by dependency type.** `.github/dependabot.yml` groups all production deps together and all dev deps together, so a single PR can contain multiple dependency updates. Also covers `github-actions` ecosystem.

7. **The `pnpm build` command doubles as type-checking.** There is no standalone `tsc --noEmit` script. Type errors surface only during `pnpm build`, which runs the full Next.js production build.

8. **XRPL WebSocket URLs cannot be overridden at runtime.** They're hardcoded constants in `lib/xrpl/networks.ts`, not read from environment variables. Changing the endpoint requires a code change and redeploy.

## Cross-references
- Build system and CI/CD: `docs/learnings/structure.md` §Build System, §CI/CD Pipeline
- CSP and API route security: `docs/learnings/api-surface.md` §Middleware & Filters
- Network URLs and trust model: `docs/learnings/integrations.md` §XRPL Network Integration
- Test configuration details: `docs/learnings/testing.md` §Test Frameworks

## Scan Limitations

- **No deployment configuration found.** No `vercel.json`, no Dockerfile, no infrastructure-as-code. The deployment platform and its configuration are not visible in the repository.
- **No middleware file.** No `middleware.ts` at the project root — rate limiting, auth, or request interception would need to be added here if needed.
- **No monitoring, logging, or observability configuration.** No APM, error tracking (Sentry, etc.), or structured logging setup was found.
- **`.env` files are gitignored.** Any local environment files that may exist on developer machines are not visible in the repository.
- **No health check endpoint.** No `/api/health` or similar route exists for uptime monitoring.
