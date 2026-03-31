<!-- scan-metadata
commit: 54a7886
branch: main
date: 2026-02-26
-->

# Documentation Inconsistencies

Discrepancies between existing documentation (CLAUDE.md, README.md) and what the code scan actually found at commit 54a7886.

## Critical

### 1. Rate limiting claimed as active but is dead code [FIXED]

- **Doc source:** CLAUDE.md → "API Conventions" and "Gotchas"
- **What it claims:** "Rate limited via token-bucket (see `lib/rate-limit.ts`)" and "API routes use a token-bucket limiter. Default: 20 requests/second, burst of 5."
- **What the code actually does:** `lib/rate-limit.ts` exports a `rateLimit()` function, but no API route imports or calls it. The rate limiter is fully implemented and tested (`lib/__tests__/rate-limit.test.ts`) but never wired into any route handler. It is dead code.
- **Evidence:** Grep for `rateLimit` or `rate-limit` imports across `app/api/` returns zero matches.
- **Suggested fix:** Change the gotcha to note that the rate limiter exists but is not currently active, and remove the "Rate limited via token-bucket" claim from API Conventions.

### 2. Response shape documented incorrectly [FIXED]

- **Doc source:** CLAUDE.md → "API Conventions"
- **What it claims:** "Responses follow `{ success: true, data }` or `{ error: "message" }` shape"
- **What the code actually does:** Successful mutations return `{ result: <XRPL TxResponse.result> }` with status 201. Successful reads return domain-specific shapes (e.g., `{ address, balances }`, `{ base, quote, buy, sell, depth }`). Errors return `{ error: "message" }`. There is no `{ success: true, data }` pattern anywhere in the API routes.
- **Evidence:** Grep for `success.*true` across `app/api/` returns zero matches.
- **Suggested fix:** Change to "Responses follow domain-specific shapes for reads and `{ result: ... }` (status 201) for mutations. Errors return `{ error: "message" }`."

### 3. Project description says credentials/domains were stripped — they weren't [FIXED]

- **Doc source:** CLAUDE.md → "Project"
- **What it claims:** "stripped multi-wallet management, credentials, domains, permissioned DEX, and currency issuance"
- **What the code actually does:** The codebase has active credential management (`app/setup/components/credential-management.tsx`, `app/api/credentials/accept/route.ts`, `app/api/credentials/delete/route.ts`), permissioned domain support (`app/trade/components/domain-selector.tsx`, `app/api/dex/domains/[domainId]/route.ts`, `lib/hooks/use-domain-authorization.ts`), and a domain-aware DEX. Only multi-wallet management and currency issuance were actually removed.
- **Suggested fix:** Change to "stripped multi-wallet management and currency issuance."

## Medium

### 4. API routes table missing 9 endpoints [FIXED]

- **Doc source:** CLAUDE.md → "API Routes (`app/api/`)"
- **What it claims:** 12 endpoints listed in the table.
- **What the code actually does:** 21 HTTP handlers exist across 18 route files. Missing from the table:
  - `accounts/[address]` has only GET listed but it's correct (just GET)
  - `accounts/[address]/fund` (POST) — Fund via faucet
  - `accounts/[address]/credentials` (GET) — List credentials
  - `accounts/[address]/trustlines` (GET) — listed as POST only, also has GET
  - `credentials/accept` (POST) — Accept credential
  - `credentials/delete` (POST) — Delete credential
  - `dex/domains/[domainId]` (GET) — Domain info
  - `dex/offers/cancel` — listed but path format inconsistent
  - `amm/info` (GET) — AMM pool info
- **Suggested fix:** Update the table to include all 21 handlers.

### 5. Key Lib Modules references a file that doesn't exist [FIXED]

- **Doc source:** CLAUDE.md → "Key Lib Modules"
- **What it claims:** "`lib/xrpl/build-dex-amount.ts` — Build XRPL Amount objects for DEX operations"
- **What the code actually does:** No file `lib/xrpl/build-dex-amount.ts` exists. Amount building is handled by `toXrplAmount()` and `fromXrplAmount()` in `lib/xrpl/types.ts`.
- **Suggested fix:** Replace with `lib/xrpl/types.ts` entry or remove.

### 6. Hooks section missing 11 hooks [FIXED]

- **Doc source:** CLAUDE.md → "Hooks (`lib/hooks/`)"
- **What it claims:** 9 hooks listed.
- **What the code actually does:** 20 hooks exist in `lib/hooks/`. Missing from the list: `use-wallet-adapter.tsx`, `use-amm-pool.ts`, `use-domain-authorization.ts`, `use-domain-mode.ts`, `use-fetch-market-data.ts`, `use-offer-expiration-timers.ts`, `use-poll-interval.ts`, `use-account-credentials.ts`, `use-qr-code.ts`, `use-trading-data-utils.ts`, `use-api-mutation.ts` (only `use-api-fetch.ts` was listed with a note about mutation).
- **Suggested fix:** Add the missing hooks to the list.

### 7. localStorage keys missing domain mode entries [FIXED]

- **Doc source:** CLAUDE.md → "localStorage Keys"
- **What it claims:** 3 key patterns listed.
- **What the code actually does:** 5 key patterns exist. Domain mode adds `xrpl-dex-portal-domain` (string, global) and `xrpl-dex-portal-domain-enabled` ("true"/"false", global). Unlike other keys, these are NOT per-network.
- **Suggested fix:** Add the two domain mode keys with a note that they are global (not per-network).

### 8. Pages table incomplete for /setup and /trade [FIXED]

- **Doc source:** CLAUDE.md → "Pages"
- **What it claims:** `/setup` is "Wallet generation/import, trust line management, data import/export". `/trade` is "DEX trading: order book, place orders, cancel orders, make-market ladder".
- **What the code actually does:** `/setup` also includes credential management and wallet connector (extension wallets). `/trade` also includes AMM pool panel, domain selector, currency pair selector, fill estimation display, and recent trades.
- **Suggested fix:** Update descriptions.

## Low

### 9. Currency encoding function name wrong [FIXED]

- **Doc source:** CLAUDE.md → "Gotchas" (Currency encoding)
- **What it claims:** "Use `encodeCurrency()` / `decodeCurrencyClient()`"
- **What the code actually does:** The actual exports are `encodeXrplCurrency()` (in `lib/xrpl/currency.ts`) and `decodeCurrency()` (in `lib/xrpl/decode-currency-client.ts`).
- **Suggested fix:** Update to correct function names.

### 10. README doesn't mention extension wallets [UNFIXED — judgment call]

- **Doc source:** README.md → "Wallet Management (Setup)"
- **What it claims:** "Generate or import an XRPL wallet (seed-based)"
- **What the code actually does:** The app supports 5 wallet types: seed, Crossmark, GemWallet, Xaman, and MetaMask Snap.
- **Reason unfixed:** README should stay user-friendly and concise. Adding technical wallet adapter details may not serve the target audience. The user can decide whether to expand this.

### 11. README "How It Works" only describes seed path [UNFIXED — judgment call]

- **Doc source:** README.md → "How It Works"
- **What it claims:** "Your wallet seed is stored in localStorage and never leaves your machine except to sign transactions through the app's server-side API routes"
- **What the code actually does:** This is accurate for seed wallets but omits that extension wallets never send the seed at all — they sign entirely client-side.
- **Reason unfixed:** The statement is true for the default wallet type. Expanding it risks overcomplicating the README intro. Left for user judgment.
