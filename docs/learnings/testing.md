<!-- scan-metadata
agent: Testing
commit: 54a7886
branch: main
date: 2026-02-26
-->

# Testing

## Overview

The XRPL DEX Portal has a two-tier testing strategy: unit tests for pure logic and hooks, and E2E smoke tests against the XRPL testnet with real network calls. The project has 37 unit test files and 3 E2E spec files (plus 1 global setup and 1 helper). All unit tests live alongside source code in `lib/` -- there are zero component-level or page-level tests under `app/`. The testing emphasis is on financial/trading logic correctness (currency encoding, order fill estimation, balance parsing, AMM math) and wallet adapter behavior, not UI rendering.

Coverage tooling is not configured -- there is no coverage reporter, threshold, or CI enforcement. The project relies on `pnpm build` (Next.js production build) as the type-check gate since there is no separate `tsc --noEmit` step.

## Key Findings

1. **No component or page tests exist.** All 37 unit test files are in `lib/`. The `app/` directory has zero test files -- no React component rendering tests, no page tests, no API route handler tests. UI behavior is validated exclusively through E2E tests.

2. **E2E tests run against real XRPL testnet with real funds.** The E2E suite generates a real testnet wallet via faucet, funds it, creates trust lines, places DEX orders, and sends XRP payments. Tests are non-hermetic and depend on testnet availability and state.

3. **E2E tests are `continue-on-error: true` in CI.** The E2E job does not block merges -- it is informational only. This is pragmatic given testnet flakiness.

4. **`vi.mock()` hoisting pattern for third-party SDKs.** Wallet adapter tests (Crossmark, GemWallet, Xaman, MetaMask Snap) declare mock functions before `vi.mock()` calls and import the module under test *after* the mock. This is the required Vitest hoisting pattern for ES module mocking.

5. **Hooks are tested via `@testing-library/react` `renderHook` with `vi.stubGlobal("fetch", ...)`.** The fetch mock pattern uses `vi.stubGlobal` rather than a library like `msw`. Response objects are constructed manually using `new Response(JSON.stringify(...))`.

6. **Some tests use implicit `globals: true`** (e.g., `normalize-offer.test.ts`, `format-time.test.ts`, `wallet-ui.test.ts` use `describe`/`it`/`expect` without importing from `vitest`), while others explicitly import `{ describe, it, expect, vi }` from `vitest`. Both patterns work due to the `globals: true` config.

7. **Test files document known bugs as comments.** `use-trading-data.test.ts` contains detailed inline comments documenting timer leak and polling race condition bugs in the hook under test, using them as tracked technical debt.

## Test Types

| Type | ~Count | Location Pattern | Run Command |
|------|--------|------------------|-------------|
| Unit (pure functions) | ~25 files | `lib/**/*.test.ts`, `lib/**/__tests__/*.test.ts` | `pnpm test` |
| Unit (hooks) | ~8 files | `lib/hooks/__tests__/*.test.ts` | `pnpm test` |
| Unit (wallet adapters) | ~6 files | `lib/wallet-adapter/__tests__/*.test.ts` | `pnpm test` |
| E2E (smoke) | 3 spec files + 1 setup | `e2e/*.spec.ts`, `e2e/global-setup.ts` | `pnpm e2e` |

## Test Frameworks

- **Vitest v4** -- Unit test runner. Configured with jsdom environment, globals enabled, path alias `@/*` resolved via `vitest.config.ts`.
- **@testing-library/react** -- Hook testing via `renderHook`, `act`, `waitFor`. Used for async hooks that fetch data or manage timers.
- **@testing-library/jest-dom** -- Listed as devDependency but not imported in any test file scanned. No `setupFiles` config references it. Appears unused.
- **Playwright** -- E2E test runner. Chromium only. Configured with 2 retries, 60s timeout, 15s expect timeout, traces on first retry, screenshots on failure.

## Test Utilities & Helpers

### `e2e/helpers/custom-select.ts`
Playwright helper for interacting with the app's custom `<CustomSelect>` combobox component. Clicks the trigger, waits for the listbox to appear, selects an option by label, and waits for the listbox to close. Used by both `global-setup.ts` and `setup.spec.ts` to switch networks.

### Inline fixture helpers (per test file)
Most test files define local fixture helpers rather than sharing them:
- `lib/xrpl/__tests__/filled-orders.test.ts`: `accountRootNode()`, `rippleStateNode()`, `makeTxEntry()` -- build XRPL transaction metadata structures.
- `lib/hooks/__tests__/use-offer-expiration-timers.test.ts`: `makeOffer()`, `makeOfferNoExpiry()` -- build offer objects with Ripple epoch timestamps.
- `lib/hooks/__tests__/use-trading-data.test.ts`: `makeBalance()`, `makeTrade()` -- build lightweight balance/trade fixtures.
- `lib/hooks/__tests__/use-trust-line-validation.test.ts`: `trustLinesResponse()`, `accountInfoResponse()`, `errorResponse()`, `defaultParams()` -- build mock fetch Response objects and hook parameters.
- `lib/xrpl/__tests__/trades-fetch.test.ts`: `makeEntry()` -- build XRPL `account_tx` transaction entries.
- `lib/xrpl/estimate-fill.test.ts`, `lib/xrpl/estimate-fill-combined.test.ts`: `level()` -- build `PricedLevel` objects from BigNumber values.
- `lib/xrpl/amm-math.test.ts`: `makePool()`, `makeParams()` -- build AMM pool info/params fixtures.

There is no shared test utility module or test factory. Each test file is self-contained.

## Mocking Strategy

| External Dependency | Mock Approach | Location |
|--------------------|---------------|----------|
| `@crossmarkio/sdk` | `vi.mock()` with hoisted mock functions | `lib/wallet-adapter/__tests__/crossmark-adapter.test.ts` |
| `@gemwallet/api` | `vi.mock()` with hoisted mock functions | `lib/wallet-adapter/__tests__/gemwallet-adapter.test.ts` |
| `xumm` (Xaman SDK) | `vi.mock()` with hoisted mock functions | `lib/wallet-adapter/__tests__/xaman-adapter.test.ts` |
| MetaMask Snap (`window.ethereum`) | `vi.mock()` with hoisted mock functions | `lib/wallet-adapter/__tests__/metamask-snap-adapter.test.ts` |
| `xrpl` (`getBalanceChanges`) | `vi.mock()` with `importOriginal` to preserve other exports | `lib/xrpl/__tests__/trades-fetch.test.ts` |
| `next/navigation` | `vi.mock()` replacing `useSearchParams`, `useRouter`, `usePathname` | `lib/hooks/__tests__/use-domain-mode.test.ts` |
| Internal hooks (`useApiFetch`, `useAccountCredentials`) | `vi.mock()` at module level | `lib/hooks/__tests__/use-domain-authorization.test.ts` |
| `fetch` (global) | `vi.stubGlobal("fetch", mockFn)` | `lib/wallet-adapter/__tests__/seed-adapter.test.ts`, `lib/hooks/__tests__/use-trust-line-validation.test.ts`, `lib/hooks/__tests__/use-fetch-market-data.test.ts` |
| `xrpl.Wallet.fromSeed` | `vi.spyOn(Wallet, "fromSeed").mockReturnValue(...)` | `lib/__tests__/api.test.ts` |
| Timers | `vi.useFakeTimers()` / `vi.advanceTimersByTime()` | `lib/__tests__/rate-limit.test.ts`, `lib/hooks/__tests__/use-poll-interval.test.ts`, `lib/hooks/__tests__/use-offer-expiration-timers.test.ts` |
| `document.visibilityState` | `Object.defineProperty(document, "visibilityState", ...)` | `lib/hooks/__tests__/use-poll-interval.test.ts` |

### Key mocking patterns:

**SDK module mocking (hoisted):** Wallet extension SDKs are mocked using the Vitest `vi.mock()` hoisting pattern. Mock function references are declared at module scope *before* the `vi.mock()` call, then the module under test is imported *after*. This is required because `vi.mock()` is hoisted to the top of the file by Vitest.

**Partial xrpl module mocking:** `trades-fetch.test.ts` uses `vi.mock("xrpl", async (importOriginal) => { ... })` to override only `getBalanceChanges` while preserving all other exports from the `xrpl` package.

**Fetch stubbing:** Rather than using a library like `msw`, tests mock `fetch` directly via `vi.stubGlobal("fetch", vi.fn())` and construct Response objects manually: `new Response(JSON.stringify(data), { status: 200 })`.

## E2E Testing Strategy

### Architecture

The E2E suite uses Playwright's **project dependency** pattern with 4 projects:

1. **`setup`** (`global-setup.ts`) -- Generates a testnet wallet, funds it via faucet, establishes an RLUSD trust line, and saves browser storage state to `.auth/wallet.json`.
2. **`setup-page`** (`setup.spec.ts`) -- Tests the `/setup` page independently in clean browser state (no dependency on the setup project).
3. **`trade-page`** (`trade.spec.ts`) -- Tests the `/trade` page. Depends on `setup` project and loads `.auth/wallet.json`.
4. **`transact-page`** (`transact.spec.ts`) -- Tests the `/transact` page. Depends on `setup` project and loads `.auth/wallet.json`.

### Wallet Provisioning

The `global-setup.ts` test navigates to `/setup`, switches to testnet, generates a wallet (30s timeout for faucet), waits for XRP balance, creates an RLUSD trust line, then saves `storageState` to `.auth/wallet.json`. This file contains localStorage entries (wallet seed/address) that dependent test projects load to skip wallet setup.

### Test Execution Order

- `setup.spec.ts` runs independently and creates its own wallet in `beforeAll` using `test.describe.serial`.
- `trade.spec.ts` and `transact.spec.ts` depend on the `setup` project and use `test.describe.serial` for ordered test execution within each file.
- The `trade.spec.ts` tests form a chain: place buy order -> cancel order -> order book click prefill.

### Resilience Patterns

- **Generous timeouts**: 30s for wallet generation (faucet), 20s for trust line confirmation, 15s for order book loading.
- **2 retries** configured globally in `playwright.config.ts`.
- **Conditional skip**: `trade.spec.ts` "order book click prefill" test gracefully skips if no clickable order book rows appear within 15s, with a debug screenshot.
- **Dialog handling**: Tests that trigger `window.confirm()` set up `page.once("dialog", d => d.accept())` before the triggering click.

### Web Server

Playwright starts the dev server via `pnpm dev` and waits for `http://localhost:3000`. In CI, `reuseExistingServer` is disabled.

## Test Patterns & Conventions

### File organization
- Pure function tests: Sibling files (`lib/xrpl/trades.test.ts` alongside `lib/xrpl/trades.ts`) or `__tests__/` directories (`lib/xrpl/__tests__/filled-orders.test.ts`).
- Hook tests: Always in `__tests__/` directories (`lib/hooks/__tests__/use-poll-interval.test.ts`).
- No consistent rule -- both patterns coexist.

### Naming
- Test files use `.test.ts` extension (never `.spec.ts` for unit tests).
- E2E files use `.spec.ts` extension.
- Describe blocks mirror the function/hook name being tested.

### Assertion style
- Standard `expect()` assertions with Vitest matchers.
- Heavy use of `toEqual`, `toBe`, `toBeNull`, `toBeUndefined`, `toHaveLength`, `toBeCloseTo` (for floating point), `toContain`, `toMatch`.
- No custom matchers defined.
- Some tests use type narrowing before assertions: `if (!result.allowed) { expect(result.retryAfterMs).toBeGreaterThan(0) }`.

### Setup/teardown
- `beforeEach` / `afterEach` for mock cleanup (`vi.clearAllMocks()`, `vi.restoreAllMocks()`, `vi.useRealTimers()`).
- `vi.useFakeTimers()` in `beforeEach`, `vi.useRealTimers()` in `afterEach` -- never left dangling.
- E2E uses `beforeAll` / `afterAll` for shared browser context in serial test groups.

### Vitest globals
- `vitest.config.ts` sets `globals: true`, so `describe`/`it`/`expect` are available without import.
- Inconsistent usage: some files import from `vitest` explicitly, others rely on globals. Both work.

### BigNumber usage in tests
- Financial/trading tests (`estimate-fill.test.ts`, `amm-math.test.ts`, `estimate-fill-combined.test.ts`) use `BigNumber` from `bignumber.js` for test inputs and assertions.
- Assertions on BigNumber values use `.toFixed(N)` for string comparison rather than numeric comparison.

### Hook testing pattern
1. `renderHook(() => useMyHook(params))` to mount.
2. `await waitFor(() => expect(result.current.loading).toBe(false))` for async state.
3. `rerender(newParams)` to test dependency changes.
4. `await act(async () => { resolvePromise(value) })` for controlled async resolution.
5. Cancellation tests verify stale responses are ignored after rerenders.

## CI/CD Test Pipeline

### Workflow: `.github/workflows/ci.yml`

Triggered on push to `main`, pull requests, and `workflow_dispatch`. Skips `.md` file changes. Uses `concurrency` with `cancel-in-progress: true` to avoid stale runs.

### Jobs (all run in parallel, no inter-job dependencies):

| Job | Timeout | Purpose | Blocks PR? |
|-----|---------|---------|------------|
| `lint` | 5 min | ESLint | Yes |
| `build` | 5 min | Next.js production build (serves as type-check) | Yes |
| `unit-tests` | 5 min | `pnpm test` (Vitest) | Yes |
| `prettier` | 5 min | Prettier check on changed files vs `main` (PR only) | Yes |
| `dependency-review` | 5 min | Dependency vulnerability review (PR only) | Yes |
| `e2e` | 15 min | `pnpm e2e` (Playwright) | **No** (`continue-on-error: true`) |

### Notable CI details:
- **No test parallelization within Vitest** -- runs as a single `pnpm test` command.
- **Playwright browser caching** -- Uses `actions/cache` for `~/.cache/ms-playwright` keyed on `pnpm-lock.yaml`. Only installs Chromium if cache misses.
- **Playwright report upload** -- Always uploaded as artifact (7-day retention), even on failure.
- **Next.js build cache** -- Uses `actions/cache` for `.next/cache` keyed on lockfile hash + source file hashes.
- **Prettier checks only changed files** -- Runs `git diff --name-only` against the base branch and checks only those files, capped at 200 files.

## Gotchas

1. **`globals: true` inconsistency.** Some test files import `{ describe, it, expect }` from `vitest`, others don't. Both work, but the inconsistency can confuse new developers. The `globals: true` setting in `vitest.config.ts` makes all Vitest globals available without import.

2. **`@testing-library/jest-dom` is installed but appears unused.** It is listed in `devDependencies` and there is no `setupFiles` configuration in `vitest.config.ts` that would register its matchers. Custom DOM matchers like `toBeInTheDocument()` are not used in any test file.

3. **E2E tests have real financial side effects on testnet.** The suite generates wallets, creates trust lines, places and cancels DEX orders, and sends XRP payments. These are real XRPL testnet transactions. Tests can fail due to testnet faucet rate limits, network instability, or unexpected testnet state.

4. **E2E `setup.spec.ts` runs independently from the `setup` project.** Despite similar names, `setup.spec.ts` (project name: `setup-page`) creates its own wallet in `beforeAll` and does NOT depend on the `setup` project's storage state. The `setup` project (`global-setup.ts`) exists solely to provision state for `trade.spec.ts` and `transact.spec.ts`.

5. **The `walletFromSeed` test needs to mock `Wallet.fromSeed`.** The XRPL wallet crypto (`@noble/curves`) does not work in jsdom. The test uses `vi.spyOn(Wallet, "fromSeed").mockReturnValue(...)` for the success path while letting the invalid-seed path hit the real implementation (which throws synchronously without needing crypto).

6. **No shared test fixture module.** Each test file defines its own helper functions and constants inline. There is no `test-utils/` or `__fixtures__/` directory. Adding shared fixtures would reduce duplication across the XRPL test files.

7. **Serial test execution in E2E.** Both `trade.spec.ts` and `transact.spec.ts` use `test.describe.serial` with shared `BrowserContext` and `Page` objects created in `beforeAll`. Tests within these serial blocks depend on side effects from previous tests (e.g., "cancel order" depends on "place buy order" having run first).

## Cross-references
- CI pipeline configuration: `docs/learnings/structure.md` §CI/CD Pipeline
- API routes being tested: `docs/learnings/api-surface.md` (endpoint inventory)
- Business logic under test: `docs/learnings/processing-flows.md` (workflow details)
- Wallet adapter mocking targets: `docs/learnings/integrations.md` §Wallet Adapter System

## Scan Limitations

- **No coverage data.** Coverage tooling is not configured, so there is no way to assess which code paths are untested without running a coverage analysis.
- **Wallet adapter tests for Xaman and MetaMask Snap** were read partially (first ~50 lines). They follow the same pattern as Crossmark and GemWallet adapter tests.
- **`use-domain-authorization.test.ts` and `use-fetch-market-data.test.ts`** were read partially. They follow the same `vi.mock()` + `renderHook()` pattern as other hook tests.
- **No integration tests exist** between API route handlers and the XRPL client. API routes are only tested indirectly through E2E tests.
- **No snapshot tests exist** anywhere in the codebase.
