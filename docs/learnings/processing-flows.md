<!-- scan-metadata
agent: Processing Flows
commit: 54a7886
branch: main
date: 2026-02-26
-->

# Processing Flows

## Overview

The XRPL DEX Portal is a single-wallet, client-side DEX trading interface for the XRP Ledger. All persistent state lives in localStorage (wallet, contacts, network selection). API routes are stateless -- the wallet seed is sent from the client on every mutation. The app has three primary workflow domains:

1. **Setup** -- wallet generation/import, trust line management, credential management, data import/export
2. **Trade** -- DEX order book viewing, order placement/cancellation, fill estimation (CLOB + AMM interleaved), filled order history
3. **Transact** -- contacts management, currency transfers with trust-line and rippling pre-validation

All financial arithmetic uses `bignumber.js` -- never native floats. A wallet adapter abstraction supports both seed-based wallets (via API routes) and browser extension wallets (Crossmark, GemWallet, Xaman, MetaMask Snap) via client-side transaction building.

## Key Findings

1. **Interleaved CLOB + AMM fill estimation**: The trade form estimates fills by walking CLOB order book levels and the AMM constant-product curve simultaneously, always consuming from whichever source offers a better price. This is done entirely client-side in `lib/xrpl/estimate-fill-combined.ts`. AMM consumption is capped at 99% of reserves to avoid the asymptote.

2. **Reactive fill detection**: The trading data hook detects when the user's own trades appear in the recent trades feed (by tracking seen trade hashes in a ref-based `Set`). When a new trade matching the user's address appears, it silently re-fetches open orders -- providing near-real-time order status updates without relying solely on the 3-second poll interval.

3. **Offer expiration timers**: A dedicated hook (`use-offer-expiration-timers.ts`) schedules a single `setTimeout` for the nearest-expiring offer within 5 minutes. When it fires, it re-fetches account offers. The effect re-runs on each offer list change, naturally cascading to the next expiration. This means O(1) active timers regardless of open order count.

4. **Domain authorization is a client-side composite check**: Authorization for permissioned domains requires fetching BOTH the domain's accepted credentials list (via `ledger_entry`) AND the user's own credentials (via `account_objects`), then matching them. The domain owner is always authorized. Expired credentials are excluded. The `useDomainAuthorization` hook composes these two data sources and tracks the earliest credential expiration.

5. **Order book buy/sell arrays cannot be trimmed server-side**: Due to how `xrpl.js` `getOrderbook()` splits offers by the `lsfSell` flag rather than currency direction, offers to sell base currency can appear in the `buy` array. The client re-categorizes by checking `taker_gets`/`taker_pays` currency matching via `buildAsks`/`buildBids`. The server sends full untrimmed arrays.

6. **Market data endpoint uses graceful partial failure**: The `/api/dex/market-data` route fetches order book and trades sequentially, each in its own try/catch. If one fails, the other still returns data. This prevents a single XRPL RPC failure from blanking the entire trading view.

7. **Wallet adapter pattern dual-paths mutations**: Seed wallets route all mutations through API routes (server-side signing via `submitAndWait`). Extension wallets build transactions client-side (`lib/wallet-adapter/build-transactions.ts`) and pass raw XRPL JSON to the extension for signing. Both paths produce the same `TxResult` shape (`{ hash, success, resultCode }`).

## Core Workflows

### 1. Wallet Generation

**Trigger**: User clicks "Generate Wallet" on the Setup page.

**Steps**:
1. `WalletSetup` calls `useWalletGeneration().generate(network, onSuccess)` (`app/setup/components/wallet-setup.tsx`)
2. `generate` calls `useApiMutation().mutate("/api/accounts/generate", { network })` (`lib/hooks/use-wallet-generation.ts`)
3. API route `POST /api/accounts/generate` (`app/api/accounts/generate/route.ts`):
   - Calls `Wallet.generate()` (xrpl.js) to create a keypair
   - If network has a faucet (testnet/devnet): connects via `getClient(networkId)`, calls `client.fundWallet(wallet, { amount: "1000" })`
   - If mainnet: no funding -- returns balance "0"
   - Returns `{ address, seed, publicKey, balance }`
4. On success, `onSuccess` callback stores `{ address, publicKey, type: "seed", seed }` via `setWallet()`, which persists to localStorage

**Error handling**: API errors surface via `useApiMutation`'s `error` state. Mainnet shows a warning that the wallet must be funded externally.

**Code location**: `lib/hooks/use-wallet-generation.ts`, `app/api/accounts/generate/route.ts`

### 2. Wallet Import (Seed)

**Trigger**: User enters a seed string and clicks "Import" on the Setup page.

**Steps**:
1. `WalletSetup.handleImport()` trims the seed (`app/setup/components/wallet-setup.tsx`)
2. Calls `Wallet.fromSeed(seed)` (xrpl.js, client-side) to derive address and public key
3. On success, calls `onSetWallet({ address, publicKey, type: "seed", seed })` which persists to localStorage
4. On failure (invalid seed), sets `importError` state

**Validation**: xrpl.js `Wallet.fromSeed()` throws if the seed format is invalid.

**Code location**: `app/setup/components/wallet-setup.tsx`

### 3. Extension Wallet Connection

**Trigger**: User clicks a browser wallet button (Crossmark, GemWallet, Xaman, MetaMask Snap) in `WalletConnector`.

**Steps**:
1. `WalletConnector` detects available wallets on mount by loading each adapter and calling `isAvailable()` (`app/setup/components/wallet-connector.tsx`)
2. User clicks a detected wallet button, triggering `handleConnect(type)`
3. `connectWallet(type, network)` in `WalletAdapterProvider` (`lib/hooks/use-wallet-adapter.tsx`):
   - Dynamically imports the adapter module via `loadExtensionAdapter(type)` (lazy-loaded from `lib/wallet-adapter/index.ts`)
   - Calls `loaded.isAvailable()` to verify extension is installed
   - Calls `loaded.connect(network)` to get `{ address, publicKey }`
   - Stores adapter instance in state, calls `setWallet({ address, publicKey, type })`
4. Wallet is persisted to localStorage (without seed for extension wallets)

**Error handling**: If extension is not installed, throws "not installed" error. Connection errors surface in the UI. On page reload, extension wallets lose their session -- `needsReconnect` flag activates, showing a "Reconnect" prompt.

**Network switching**: When the user switches networks, the `WalletAdapterProvider` automatically disconnects extension wallets (the `useEffect` on `state.network`).

**Code location**: `app/setup/components/wallet-connector.tsx`, `lib/hooks/use-wallet-adapter.tsx`, `lib/wallet-adapter/index.ts`

### 4. Trust Line Creation

**Trigger**: User clicks "Trust {currency}" (quick trust) or submits the custom trust line form on the Setup page.

**Steps**:
1. `TrustLineManagement.handleQuickTrust(currency, issuer)` is called (`app/setup/components/trust-line-management.tsx`)
2. Pre-validation: checks XRP balance >= 2 (needed for reserve)
3. Calls `adapterSetTrustline({ address, currency, issuer, limit: "1000000", network })`
4. **Seed wallet path**: `SeedWalletAdapter.setTrustline()` POSTs to `/api/accounts/{address}/trustlines` (`lib/wallet-adapter/seed-adapter.ts`)
5. API route `POST /api/accounts/{address}/trustlines` (`app/api/accounts/[address]/trustlines/route.ts`):
   - Validates required fields (`seed`, `currency`, `issuer`, `limit`)
   - Derives wallet from seed, validates it matches the address
   - Encodes currency via `encodeXrplCurrency()` (handles 3-char standard codes and 4-20 char non-standard codes)
   - Builds `TrustSet` transaction
   - Calls `submitTxAndRespond(client, trustSet, wallet)` which uses `client.submitAndWait()`
6. **Extension wallet path**: Builds `TrustSet` transaction client-side via `buildTrustSetTx()` and passes to extension for signing
7. On success, calls `onRefresh()` which increments `refreshKey`, triggering re-fetch of trust lines and balances

**Validation**: The `DEFAULT_TRUST_LINE_LIMIT` is "1000000". Currency encoding validates code length (3-char standard, 4-20 char non-standard, or 40-char pre-encoded hex).

**Code location**: `app/setup/components/trust-line-management.tsx`, `app/api/accounts/[address]/trustlines/route.ts`

### 5. Credential Accept/Delete

**Trigger**: User clicks "Accept" or "Delete" on a credential in the Credentials section.

**Steps**:
1. `CredentialManagement.handleAccept(cred)` or `handleDelete(cred)` (`app/setup/components/credential-management.tsx`)
2. Calls `acceptCredential({ issuer, credentialType, network })` or `deleteCredential(...)` through the wallet adapter
3. **Seed path**: POSTs to `/api/credentials/accept` or `/api/credentials/delete`
4. API route validates fields, encodes credential type via `encodeCredentialType()` (raw hex, NOT 40-char zero-padded currency format)
5. Builds `CredentialAccept` or `CredentialDelete` transaction and submits
6. On success, `onRefresh()` re-fetches credentials

**Display logic**: Credentials are sorted pending-first, then accepted. Expired credentials are shown with reduced opacity and "Expired" badge. Only non-expired pending credentials show the "Accept" button.

**Code location**: `app/setup/components/credential-management.tsx`, `app/api/credentials/accept/route.ts`, `app/api/credentials/delete/route.ts`

### 6. DEX Order Placement

**Trigger**: User fills in the trade form (amount, price, execution type) and clicks "Place Buy/Sell Order".

**Steps**:
1. `TradeForm.handleSubmit()` validates inputs (`app/trade/components/trade-form.tsx`):
   - Amount and price must be positive numbers (BigNumber validation)
   - Checks `insufficientBalance` -- compares spend amount against available balance
   - Checks `domainBlocked` -- if domain is active and auth status is "unauthorized"
2. Builds `takerGets` and `takerPays` objects:
   - **Buy**: `takerGets` = quote currency (what user pays), `takerPays` = base currency (what user receives)
   - **Sell**: `takerGets` = base currency (what user offers), `takerPays` = quote currency (what user receives)
   - Total = amount * price (computed via BigNumber)
3. Builds flags array from execution type, sell mode, and hybrid mode checkboxes
4. Converts expiration datetime to Ripple epoch via `toRippleEpoch()`
5. Attaches `domainID` if active domain is set
6. Calls `adapterCreateOffer(offerParams)` through the wallet adapter
7. **Seed path**: POSTs to `/api/dex/offers` (`app/api/dex/offers/route.ts`):
   - Validates `takerGets`, `takerPays` via `validateDexAmount()` (currency + value + issuer for non-XRP)
   - Validates optional `expiration`, `offerSequence`, `domainID`, `flags`
   - Derives wallet from seed
   - Converts amounts via `toXrplAmount()`, resolves flags via `resolveOfferFlags()`
   - Builds `OfferCreate` transaction and submits
8. On success: clears form, shows success message for `SUCCESS_MESSAGE_DURATION_MS`, then calls `onSubmitted()` (triggers refresh)
9. On failure: checks `result.success` -- if false, displays `result.resultCode`

**Offer flags**: `passive`, `immediateOrCancel`, `fillOrKill`, `sell`, `hybrid`. These are OR'd into a single integer via `resolveOfferFlags()`.

**Code location**: `app/trade/components/trade-form.tsx`, `app/api/dex/offers/route.ts`, `lib/xrpl/offers.ts`

### 7. DEX Order Cancellation

**Trigger**: User clicks "Cancel" on an open order in the orders sheet.

**Steps**:
1. `TradePage.handleCancel(seq)` is called (`app/trade/page.tsx`)
2. Guards against double-submission (`cancellingSeq !== null`)
3. Sets `cancellingSeq` to the sequence number (disables all cancel buttons)
4. Calls `adapterCancelOffer({ offerSequence: seq, network })`
5. **Seed path**: POSTs to `/api/dex/offers/cancel` (`app/api/dex/offers/cancel/route.ts`):
   - Validates `seed` and `offerSequence`
   - Builds `OfferCancel` transaction and submits
6. On success, calls `onRefresh()` to re-fetch all trading data
7. Finally block clears `cancellingSeq`

**Cancel visibility for permissioned offers**: An offer can only be cancelled from the orders sheet if: (a) it's a hybrid offer, or (b) it belongs to the currently active domain, or (c) it's an open-DEX offer when no domain is active.

**Code location**: `app/trade/page.tsx`, `app/api/dex/offers/cancel/route.ts`

### 8. Currency Transfer (Payment)

**Trigger**: User clicks "Send" on the Transact page, fills in the transfer modal, and submits.

**Steps**:
1. `TransferModal` loads balances via `useBalances()` and presents a currency selector (`app/transact/components/transfer-modal.tsx`)
2. User selects currency, amount, and recipient (contact or ad-hoc address + optional destination tag)
3. **Trust line validation** (`lib/hooks/use-trust-line-validation.ts`):
   - Skipped for XRP transfers
   - Skipped for burns (sending to issuer)
   - For issued currencies: fetches recipient's trust lines via `/api/accounts/{dest}/trustlines`
   - Checks if recipient has a matching trust line (by issuer + currency, handling hex-encoded codes)
   - If trust line exists and sender is not the issuer: fetches issuer's `account_info` and checks `DefaultRipple` flag (`LSF_DEFAULT_RIPPLE = 0x00800000`)
4. Submission is blocked if: no trust line, rippling not enabled, or amount exceeds balance
5. Calls `adapterSendPayment(paymentParams)` through the wallet adapter
6. **Seed path**: POSTs to `/api/transfers` (`app/api/transfers/route.ts`):
   - Validates required fields, recipient address, amount
   - Builds `Payment` transaction:
     - XRP: converts to drops via `xrpToDrops()`
     - Issued: encodes currency via `encodeXrplCurrency()`, includes issuer
   - Attaches optional `DestinationTag`
   - Submits via `submitTxAndRespond()`
7. On success, shows success message then calls `onComplete()` (closes modal, refreshes)

**Burn detection**: If the destination address equals the issuer address for an issued currency, the UI shows a warning that this will burn tokens and reduce outstanding supply. Trust line validation is skipped for burns.

**Code location**: `app/transact/components/transfer-modal.tsx`, `lib/hooks/use-trust-line-validation.ts`, `app/api/transfers/route.ts`

### 9. Market Data Fetching (Trade Page Load)

**Trigger**: Currency pair selection on the Trade page (or page load with RLUSD/XRP default).

**Steps**:
1. `TradePage` sets default pair based on network -- RLUSD/XRP when available, XRP otherwise (`app/trade/page.tsx`)
2. `useTradingData()` orchestrates all data fetching (`lib/hooks/use-trading-data.ts`):
   - Fetches balances via `useBalances()` -> `/api/accounts/{addr}/balances`
   - Builds currency options from balances + well-known currencies + custom currencies (`buildCurrencyOptions()`)
   - Resolves selected currencies from encoded "currency|issuer" string values
   - Fetches market data via `useFetchMarketData()` -> `/api/dex/market-data`
   - Fetches account offers via direct fetch -> `/api/accounts/{addr}/offers`
   - Fetches filled orders from transaction history -> `/api/accounts/{addr}/transactions` (limit=200), parsed via `parseFilledOrders()`
3. `useAmmPool()` fetches AMM pool info -> `/api/amm/info`
4. `useDomainAuthorization()` checks domain credentials if domain mode is active

**Server-side market-data composition** (`app/api/dex/market-data/route.ts`):
1. Validates currency pair query params
2. If domain is active: calls `fetchPermissionedOrderbook()` (raw `book_offers` RPC with domain filter, two parallel calls for ask/bid)
3. If no domain: calls `fetchAndNormalizeOrderbook()` (uses `client.getOrderbook()`)
4. Both paths normalize offers via `normalizeOffer()` and compute depth via `aggregateDepth()`
5. Fetches trades via `fetchAndCacheTrades()` (queries `account_tx` for the issuer account, parses `OfferCreate` transactions)
6. Returns `{ orderbook, depth, trades }` with partial failure tolerance

**Code location**: `lib/hooks/use-trading-data.ts`, `lib/hooks/use-fetch-market-data.ts`, `app/api/dex/market-data/route.ts`, `lib/xrpl/orderbook-helpers.ts`

### 10. Fill Estimation (Client-Side)

**Trigger**: User enters an amount in the trade form.

**Steps**:
1. `TradeForm` computes `fillEstimate` in a `useMemo` (`app/trade/components/trade-form.tsx`)
2. Combines all order book entries (buy + sell arrays), then:
   - Builds ask levels via `buildAsks()` -- filters offers where `taker_gets` matches base currency, sorts descending by price
   - Builds bid levels via `buildBids()` -- filters offers where `taker_pays` matches base currency, sorts descending by price
3. Computes mid price from best ask and best bid
4. Calls `estimateFillCombined(levels, parsedAmount, mid, ammParams, side)` (`lib/xrpl/estimate-fill-combined.ts`):
   - Builds `AmmPoolParams` from `ammPool` via `buildAmmPoolParams()` (returns null if pool doesn't exist, reserves are zero, or either asset is frozen)
   - Walks CLOB levels and AMM curve together in a loop:
     - At each step, computes AMM marginal price via `ammMarginalBuyPrice()` or `ammMarginalSellPrice()`
     - Determines which source offers a better price (lower for buys, higher for sells)
     - If AMM is better: calculates how much can be consumed before its price crosses the next CLOB level via `ammMaxBuyBeforePrice()` / `ammMaxSellBeforePrice()`
     - Computes cost via `ammBuyCost()` or `ammSellProceeds()` (integral of marginal price over interval)
     - If CLOB is better: consumes from the current level
   - Returns `{ avgPrice, worstPrice, slippage, filledAmount, totalCost, fullFill, clobFilled, ammFilled }`
5. UI displays: avg price, worst price, total cost/proceeds, slippage vs mid, source breakdown (CLOB vs AMM), and partial fill warning

**AMM math**: Constant-product (x * y = k) with trading fees applied per XLS-30d spec. Fees are applied to the input asset (quote for buys, base for sells). AMM consumption capped at 99% of reserves.

**Code location**: `app/trade/components/trade-form.tsx`, `lib/xrpl/estimate-fill-combined.ts`, `lib/xrpl/amm-math.ts`, `lib/xrpl/order-book-levels.ts`

### 11. Data Import/Export

**Trigger**: User clicks "Import JSON" or "Export as JSON" in the Data Management section.

**Steps (Export)**:
1. `DataManagement.handleExport()` serializes `{ network, wallet, contacts }` as JSON (`app/setup/components/data-management.tsx`)
2. Creates a Blob, generates an object URL, triggers download as `xrpl-dex-portal-{network}-{date}.json`

**Steps (Import)**:
1. `DataManagement.handleImport()` creates a file input accepting `.json`
2. Reads file, parses JSON
3. Validates: network must be "testnet"/"devnet"/"mainnet", wallet must have `address` and `publicKey` (seed or type field)
4. If existing wallet, confirms replacement
5. Calls `onImport({ network, wallet, contacts })` which writes directly to localStorage for the imported network's keys and updates React state

**Code location**: `app/setup/components/data-management.tsx`, `lib/hooks/use-app-state.tsx`

## Polling & Real-time Data

### Polling Architecture

The trade page uses a multi-layered approach to keep data fresh:

1. **Primary poll**: `usePollInterval(fetchSilent, 3000, pollEnabled)` (`lib/hooks/use-poll-interval.ts`)
   - Calls `fetchSilent` every 3 seconds when `enabled` is true AND the page tab is visible
   - `fetchSilent` fetches market data (order book + trades) without setting loading states
   - Uses an in-flight guard (`inFlightRef`) to prevent overlapping async calls
   - Resets the guard when dependencies change (fixes race condition on interval restart)

2. **Page visibility detection**: `usePageVisible()` (`lib/hooks/use-page-visible.ts`)
   - Pauses polling when tab is hidden, resumes when visible
   - Prevents wasted API calls and XRPL WebSocket load when user is away

3. **Reactive fill detection**: When polling returns new trades, `detectNewOwnTrades()` checks if any match the user's address. If so, it silently re-fetches account offers. This provides faster order status updates than the poll interval alone.

4. **Offer expiration timers**: `useOfferExpirationTimers()` schedules a single timer for the nearest expiration within a 5-minute window. When it fires (with 1s buffer after expiry), it re-fetches open orders. This ensures expired offers disappear from the UI without waiting for the next poll.

5. **Manual refresh**: The `refreshKey` pattern -- incrementing a counter re-triggers all `useEffect` hooks that depend on it. Used after mutations (order placement, cancellation, trust line creation, etc.).

### Polling Intervals and Cache Headers

| Data Source | Interval | Cache |
|---|---|---|
| Market data (order book + trades) | 3 seconds (poll) | `s-maxage=3, stale-while-revalidate=6` |
| Account offers | On demand (reactive fill detection + poll + refresh) | No cache |
| AMM pool info | On `refreshKey` change only | `s-maxage=3, stale-while-revalidate=6` (or `s-maxage=10` when pool doesn't exist) |
| Balances | On `refreshKey` change only | No cache |
| Filled orders | On `refreshKey` change only | No cache |

### Server-side Trades Cache

`lib/xrpl/trades.ts` maintains an in-memory `Map` cache keyed by `"network:base:baseIssuer:quote:quoteIssuer:domain"`. New trades are merged with cached trades, deduplicated by hash, sorted by time descending, and capped at 50 entries. This reduces XRPL RPC load on repeated poll requests.

## Business Rules

### Order Book Level Building

Orders from XRPL's `getOrderbook()` are re-categorized client-side because the XRPL splits by `lsfSell` flag, not currency direction:

- **Asks** (`buildAsks`): Entries where `taker_gets` matches the base currency. These are offers to sell base currency. Price = `taker_pays_value / taker_gets_value`. Uses funded amounts when available. Sorted descending by price.
- **Bids** (`buildBids`): Entries where `taker_pays` matches the base currency. These are offers to buy base currency. Price = `taker_gets_value / taker_pays_value`. Uses funded amounts when available. Sorted descending by price.

Both functions filter out unfunded offers (zero amount or zero price).

### Depth Aggregation

`aggregateDepth()` computes:
- Bid depth (quote currency) = sum of `taker_gets` (funded when available) across buy offers
- Ask depth (base currency) = sum of `taker_gets` (funded when available) across sell offers
- Level counts exclude offers with zero funded value

### Order Book Display Metrics

The order book component (`order-book.tsx`) computes:
- **Mid price**: `(bestAsk + bestBid) / 2`
- **Spread**: `bestAsk - bestBid`, also shown in basis points `(spread / mid * 10000)`
- **Micro-price**: Volume-weighted price at top of book: `(bestBid * bestAskVol + bestAsk * bestBidVol) / (bestBidVol + bestAskVol)`
- **Weighted mid**: VWAP across all visible levels

### Trade Parsing

Trades are extracted from `account_tx` of the issuer account (`lib/xrpl/trades.ts`):
1. Filter to `OfferCreate` transactions with `tesSUCCESS`
2. Domain filtering: if domain active, only include transactions with matching `DomainID` (unless `tfHybrid` flag is set, in which case include regardless)
3. Use `getBalanceChanges(meta)` to compute balance deltas
4. Skip the issuer account's own changes (they're counterparty to all trades)
5. Sum positive deltas for base and quote currencies across all non-issuer accounts
6. Trade is valid only if both base and quote totals > 0
7. Side is determined by `TakerPays` currency: if it matches base, it's a "buy"
8. Price = quoteTotal / baseTotal (6 significant digits)

### Filled Order Detection

`parseFilledOrders()` (`lib/xrpl/filled-orders.ts`) parses the wallet's own `account_tx`:
1. Filter to `OfferCreate` with `tesSUCCESS` where `Account === walletAddress`
2. Compute the wallet's own balance deltas (not other accounts')
3. Filter out fee-only XRP changes (< 0.001) to avoid false positives from unfilled offers
4. Side: if base delta is positive (received base), it's a "buy"
5. Price = `|quoteDelta| / |baseDelta|`
6. Includes `DomainID` from the transaction if present

### Currency Encoding

- Standard codes: 3-char alphanumeric, passed through
- Non-standard (4-20 chars): hex-encoded and right-padded to 40 hex chars
- Already hex (40 hex chars): uppercased and passed through
- Credential types: raw hex encoding (NOT 40-char zero-padded) -- different function (`encodeCredentialType`)

### AMM Constant-Product Math

All formulas derived from x * y = k with trading fees on the input asset:

- **Marginal buy price**: `Q*B / ((B - consumed)^2 * (1-f))`
- **Marginal sell price**: `Q*B*(1-f) / (B + consumed*(1-f))^2`
- **Max buy before price P**: `B - sqrt(Q*B / (P*(1-f)))`
- **Max sell before price P**: `(sqrt(Q*B*(1-f) / P) - B) / (1-f)`
- **Buy cost**: `Q*B*delta / ((B-consumed-delta)*(B-consumed)*(1-f))`
- **Sell proceeds**: `Q*B*delta*(1-f) / ((B+consumed*(1-f)) * (B+(consumed+delta)*(1-f)))`

Fee rate = `tradingFee / 100,000` (raw XRPL integer to fraction).

### Trust Line Validation for Transfers

Before allowing a payment of issued currency:
1. Skip validation for XRP transfers
2. Skip validation for burns (sending back to issuer)
3. Fetch recipient's trust lines via API
4. Check for matching trust line (by issuer + currency, with hex-decoded currency comparison)
5. If trust line exists and sender is not the issuer: fetch issuer's `account_info`, check `DefaultRipple` flag
6. Block submission if no trust line or rippling not enabled (with appropriate warning messages)

### Permissioned Domain Authorization

Authorization check in `useDomainAuthorization`:
1. Domain owner is always authorized
2. No wallet connected = authorized (read-only viewing allowed)
3. Fetch domain info (via `ledger_entry` by index) to get accepted credentials list
4. Fetch user's credentials (via `account_objects` type: "credential", filtered to Subject === address)
5. Match: user must hold at least one accepted, non-expired credential whose issuer + type matches the domain's list
6. Track the latest expiration among matching credentials (shown as warning in trade form)

### Offer Cancellation Permissions

In the orders sheet, cancel is only available when:
- The offer is a hybrid offer (visible in both open and permissioned books), OR
- The offer's domain matches the currently active domain, OR
- The offer has no domain and no domain is currently active

This prevents accidentally cancelling offers in a different domain context.

## Error & Recovery Flows

### API Error Handling

All API routes use `apiErrorResponse()` (`lib/api.ts`) as a catch-all:
- In development: surfaces the actual error message
- In production: returns the generic fallback message
- XRPL "actNotFound" errors return 404 when `checkNotFound` is enabled
- Account balances and trust lines gracefully handle missing accounts (return empty arrays with 200)

### Transaction Failure Handling

`submitTxAndRespond()` (`lib/api.ts`):
1. Calls `client.submitAndWait(tx, { wallet })` -- waits for ledger validation
2. Extracts `TransactionResult` from `meta`
3. If not `tesSUCCESS`: returns 400 with friendly error message from `TEC_MESSAGES` map + raw result code
4. Known error codes mapped in `lib/xrpl/transaction-errors.ts`: `tecPATH_DRY`, `tecNO_LINE`, `tecUNFUNDED_PAYMENT`, `tecNO_DST`, `tecFROZEN`, etc.

### Client-Side Error Patterns

- **useApiFetch**: Sets `error` state from `json.error` (API error) or `err.message` (network error). Returns empty data on error.
- **useApiMutation**: Sets `error` state, returns `null` from `mutate()` on failure. Callers check return value.
- **Wallet adapter**: `SeedWalletAdapter.postAndParse()` throws on non-ok responses, including the error message from the API. Extension adapters throw from their respective SDKs. All caught by the calling component's try/catch.
- **Trade form**: Distinguishes between `result.success === false` (transaction submitted but rejected by ledger, shows `resultCode`) and thrown errors (network/runtime errors, shows extracted message).

### Hydration Safety

- `useLocalStorage` returns `initialValue` until the `useEffect` on mount runs, then sets `hydrated = true`
- `useAppState` exposes `hydrated` flag -- all pages gate rendering behind `if (!hydrated) return <LoadingScreen />`
- Legacy wallet migration: wallets without a `type` field (pre-wallet-adapter data) are automatically migrated to `type: "seed"`

### Extension Wallet Session Recovery

- Extension wallet sessions are lost on page reload (no seed is persisted)
- `needsReconnect` flag in `WalletAdapterProvider` detects this state (wallet type is not "seed" but no adapter loaded)
- UI shows "Wallet session expired" with Reconnect/Disconnect buttons
- Reconnect calls `connectWallet(wallet.type, network)` which re-loads the adapter and re-connects

## Gotchas

1. **XRPL `getOrderbook` buy/sell split**: The XRPL splits offers by the `lsfSell` flag (0x00020000), not by currency direction. Offers to sell base can appear in the `buy` array. The client must re-categorize. The server must NOT trim arrays independently.

2. **Funded amounts for depth**: Order book entries may have `taker_gets_funded` and `taker_pays_funded` fields (partial fills or unfunded offers). All depth calculations and level building use funded amounts when available, falling back to regular amounts. This is critical for showing actual fillable liquidity.

3. **Currency encoding vs credential encoding**: `encodeXrplCurrency()` produces 40-char zero-padded hex for non-standard codes. `encodeCredentialType()` produces raw hex without padding. These are fundamentally different functions despite both converting strings to hex.

4. **Client-side credential type encoding uses TextEncoder**: The `build-transactions.ts` file has its own `encodeCredentialTypeClient()` using `TextEncoder` instead of `Buffer` (since it runs in the browser). It must stay in sync with the server-side version.

5. **Permissioned orderbook uses raw `book_offers`**: Unlike the regular orderbook which uses `client.getOrderbook()`, the permissioned orderbook uses two parallel `book_offers` RPC calls with the `domain` parameter. This means the buy/sell categorization is different -- `book_offers` returns asks and bids in separate calls.

6. **Trade parser over-fetches**: `TRADES_FETCH_MULTIPLIER = 5`, so fetching 50 trades actually requests 250 transactions. Many won't match the currency pair, so over-fetching increases the chance of finding enough valid trades.

7. **Ripple epoch offset**: XRPL timestamps use seconds since 2000-01-01 (offset: 946684800 seconds from Unix epoch). The `toRippleEpoch()` and `fromRippleEpoch()` functions handle conversion. Offer expirations use Ripple epoch.

8. **Silent vs non-silent fetches**: Many fetch functions have a `silent` parameter. When `silent = true`, loading states are not set and errors don't clear existing data. This is used for polling to avoid UI flickering on repeated fetches.

9. **AMM reserve cap at 99%**: The combined fill estimator caps AMM consumption at 99% of base reserves (`AMM_RESERVE_CAP = 0.99`) to avoid the asymptote in the constant-product curve. In practice, consuming 100% of one reserve would require infinite of the other.

10. **Account offers use `account_objects` not `account_offers`**: The `/api/accounts/{address}/offers` route uses `account_objects` with `type: "offer"` instead of the `account_offers` command. This is because `account_objects` returns full ledger entries including `DomainID` for permissioned offers, which `account_offers` does not.

11. **Pair filtering shows ALL user offers regardless of domain**: On the trade page, the user's open orders for a pair include offers from all domains (not just the active one). This is intentional -- they're the user's own orders and should always be visible. The cancel button visibility is what's domain-scoped.

## Cross-references
- Entity/type definitions: `docs/learnings/data-model.md` (all TypeScript interfaces)
- API endpoint details: `docs/learnings/api-surface.md` (request validation, response shapes)
- XRPL client and wallet adapters: `docs/learnings/integrations.md` (connection lifecycle, adapter pattern)
- Polling and caching config: `docs/learnings/config-ops.md` §API Limits

## Scan Limitations

- **Extension wallet adapter internals not fully traced**: The four extension adapters (`crossmark-adapter.ts`, `gemwallet-adapter.ts`, `xaman-adapter.ts`, `metamask-snap-adapter.ts`) were not read in detail. Their external interfaces and the adapter pattern were covered.
- **Rate limiting not traced**: `lib/rate-limit.ts` is mentioned in CLAUDE.md but not used by any API route in the current codebase (may have been removed or not yet integrated).
- **Xaman QR payload flow**: The Xaman adapter has a special `setPayloadCallback` mechanism for QR-based signing that was only partially traced through the context provider.
- **Custom trust line form and custom currency form**: The `CustomTrustLineForm` and `CustomCurrencyForm` components were not read; their parent components and the hooks they use were covered.
- **Network configuration details**: `lib/xrpl/networks.ts` and `lib/xrpl/client.ts` (singleton WebSocket client) were not read in detail -- these are integration-layer concerns.
