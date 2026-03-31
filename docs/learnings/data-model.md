<!-- scan-metadata
agent: Data Model
commit: 54a7886
branch: main
date: 2026-02-26
-->

# Data Model

## Overview

The data model comprises ~25 distinct TypeScript interfaces/types spanning three storage layers: **browser localStorage** (5 key patterns), **server-side in-memory caches** (trades, rate-limit buckets), and the **XRPL ledger** (the authoritative source for all on-chain data). There is no database. All persisted client state is JSON-serialized to localStorage and isolated per network. On-chain data (balances, offers, trust lines, credentials, AMM pools) is fetched from XRPL WebSocket nodes via server-side API routes and held only in React component state.

Key entity relationships: `PersistedState` owns one optional `WalletInfo`, which is typed by `WalletType` (5 variants). `Contact[]` is stored separately per network. Trade/order book data flows from XRPL through normalization functions into `OrderBookEntry`, `Trade`, `FilledOrder`, and `RecentTrade` shapes. The wallet adapter layer defines a uniform `WalletAdapter` interface with 6 transaction methods, parameterized by dedicated `*Params` types.

## Key Findings

1. **Wallet migration for legacy data**: `use-app-state.tsx` contains an inline migration that adds `type: "seed"` to any persisted wallet object missing the `type` field. This handles data created before the wallet adapter system was introduced.

2. **Two parallel trade types with identical shapes**: `Trade` (in `lib/xrpl/trades.ts`) and `RecentTrade` (in `app/trade/components/recent-trades.tsx`) have the exact same field set (`side`, `price`, `baseAmount`, `quoteAmount`, `account`, `time`, `hash`) but are defined as separate interfaces in separate files. `FilledOrder` adds an optional `domainID` and removes `account` (since filled orders are always the user's own).

3. **`useApiFetch` always returns `T[]`, never `T`**: The generic fetch hook wraps all API responses in an array. For single-object endpoints (like domain info or AMM pool info), consumers must wrap: `(json) => [json as unknown as T]` and unwrap with `data[0]`.

4. **Server-side in-memory trade cache**: `lib/xrpl/trades.ts` maintains a `Map<string, Trade[]>` keyed by `"network:base:baseIssuer:quote:quoteIssuer:domain"`. This cache persists across requests within the same server process but is not distributed. Capped at 50 entries per key.

5. **Two separate currency encoding systems**: Currency codes use 40-char zero-padded hex (`encodeXrplCurrency`), while credential types use raw hex without padding (`encodeCredentialType`). Confusing these produces silent data corruption. Additionally, `build-transactions.ts` has a client-safe version (`encodeCredentialTypeClient`) using `TextEncoder` instead of `Buffer`.

6. **Domain mode adds two extra localStorage keys**: Beyond the three documented keys (`network`, `state-{network}`, `contacts-{network}`), the domain mode system persists `xrpl-dex-portal-domain` and `xrpl-dex-portal-domain-enabled` -- these are not per-network.

7. **AMM fill estimation interleaves CLOB and AMM**: The `estimateFillCombined` function walks CLOB price levels and the AMM constant-product curve simultaneously, consuming from whichever offers the better price at each step. This is not a simple "CLOB first, AMM second" model.

## Core Entities

### WalletInfo
**Purpose**: Represents a connected wallet.
**Defined in**: `lib/types.ts`
**Stored in**: localStorage key `xrpl-dex-portal-state-{network}` (inside `NetworkData.wallet`)

| Field | Type | Description |
|-------|------|-------------|
| `address` | `string` | XRPL classic address (e.g., `r...`) |
| `publicKey` | `string` | Hex public key |
| `type` | `WalletType` | One of `"seed" \| "crossmark" \| "gemwallet" \| "xaman" \| "metamask-snap"` |
| `seed` | `string?` | Secret seed, only present for `type: "seed"` wallets |

**Relationships**: Owned by `PersistedState`. The `type` field determines which `WalletAdapter` implementation is used at runtime.

### PersistedState
**Purpose**: Top-level persisted application state combining network selection and wallet.
**Defined in**: `lib/types.ts`
**Stored in**: Reconstructed from two localStorage keys (`xrpl-dex-portal-network` + `xrpl-dex-portal-state-{network}`)

| Field | Type | Description |
|-------|------|-------------|
| `network` | `"devnet" \| "testnet" \| "mainnet"` | Active XRPL network |
| `wallet` | `WalletInfo \| null` | Connected wallet or null |

### Contact
**Purpose**: A saved recipient address for the transact page.
**Defined in**: `lib/types.ts`
**Stored in**: localStorage key `xrpl-dex-portal-contacts-{network}`

| Field | Type | Description |
|-------|------|-------------|
| `label` | `string` | User-defined name |
| `address` | `string` | XRPL classic address |
| `destinationTag` | `number?` | Optional destination tag for exchanges/services |

### BalanceEntry
**Purpose**: A single currency balance for an account (XRP or issued currency).
**Defined in**: `lib/types.ts`
**Stored in**: Not persisted -- fetched from XRPL via `/api/accounts/[address]/balances`

| Field | Type | Description |
|-------|------|-------------|
| `currency` | `string` | Currency code (e.g., `"XRP"`, `"RLUSD"`, or 40-char hex) |
| `value` | `string` | Balance amount as string (BigNumber-safe) |
| `issuer` | `string?` | Issuer address (absent for XRP) |

### TrustLine
**Purpose**: A trust line between the account and an issuer.
**Defined in**: `lib/types.ts`
**Stored in**: Not persisted -- fetched from XRPL via `/api/accounts/[address]/trustlines`

| Field | Type | Description |
|-------|------|-------------|
| `account` | `string` | Issuer's address |
| `currency` | `string` | Currency code |
| `balance` | `string` | Current balance on the trust line |
| `limit` | `string` | Maximum amount the account trusts |

### OrderBookEntry
**Purpose**: A single offer in the order book (normalized from XRPL `BookOffer`).
**Defined in**: `lib/types.ts`
**Stored in**: Not persisted -- fetched from XRPL via `/api/dex/orderbook`

| Field | Type | Description |
|-------|------|-------------|
| `account` | `string` | Offer creator's address |
| `taker_gets` | `OrderBookAmount` | What the taker gets (offer creator sells) |
| `taker_pays` | `OrderBookAmount` | What the taker pays (offer creator buys) |
| `taker_gets_funded` | `OrderBookAmount?` | Funded amount of taker_gets (actual fillable) |
| `taker_pays_funded` | `OrderBookAmount?` | Funded amount of taker_pays |
| `quality` | `string` | Exchange rate |
| `sequence` | `number` | Offer sequence number (used for cancellation) |

### OrderBookAmount
**Purpose**: Amount object within order book entries.
**Defined in**: `lib/types.ts`

| Field | Type | Description |
|-------|------|-------------|
| `currency` | `string` | Currency code |
| `value` | `string` | Amount as string |
| `issuer` | `string?` | Issuer address (absent for XRP) |

### DexAmount
**Purpose**: Generic currency amount used in DEX API requests.
**Defined in**: `lib/xrpl/types.ts`

| Field | Type | Description |
|-------|------|-------------|
| `currency` | `string` | Currency code |
| `issuer` | `string?` | Issuer address |
| `value` | `string` | Amount as string |

**Relationships**: Used as the canonical amount type in `CreateOfferRequest`, `CreateOfferParams`, and converted to/from XRPL `Amount` via `toXrplAmount()`/`fromXrplAmount()`.

### DepthSummary
**Purpose**: Aggregated order book depth statistics.
**Defined in**: `lib/types.ts`

| Field | Type | Description |
|-------|------|-------------|
| `bidVolume` | `string` | Total bid volume in quote currency |
| `bidLevels` | `number` | Number of bid price levels |
| `askVolume` | `string` | Total ask volume in base currency |
| `askLevels` | `number` | Number of ask price levels |

### Trade / RecentTrade
**Purpose**: A parsed trade from XRPL transaction history.
**Defined in**: `lib/xrpl/trades.ts` (`Trade`) and `app/trade/components/recent-trades.tsx` (`RecentTrade`)
**Stored in**: Server-side in-memory cache (`tradesCache` Map)

| Field | Type | Description |
|-------|------|-------------|
| `side` | `"buy" \| "sell"` | Direction relative to the base currency |
| `price` | `string` | Quote/base price (6 significant digits) |
| `baseAmount` | `string` | Amount in base currency |
| `quoteAmount` | `string` | Amount in quote currency |
| `account` | `string` | Transaction initiator's address |
| `time` | `string` | ISO timestamp from ledger close time |
| `hash` | `string` | Transaction hash (used for deduplication) |

### FilledOrder
**Purpose**: A filled order from the user's own transaction history.
**Defined in**: `lib/xrpl/filled-orders.ts`

| Field | Type | Description |
|-------|------|-------------|
| `side` | `"buy" \| "sell"` | Buy if user received base currency |
| `price` | `string` | Quote/base price, or `"--"` for partial fills |
| `baseAmount` | `string` | Base currency amount filled |
| `quoteAmount` | `string` | Quote currency amount filled |
| `time` | `string` | ISO timestamp |
| `hash` | `string` | Transaction hash |
| `domainID` | `string?` | Permissioned domain ID if applicable |

### AccountOffer
**Purpose**: An open offer belonging to the user's account.
**Defined in**: `lib/hooks/use-trading-data.ts`

| Field | Type | Description |
|-------|------|-------------|
| `seq` | `number` | Offer sequence number |
| `flags` | `number` | XRPL offer flags bitmask |
| `taker_gets` | `OrderBookAmount` | What taker gets |
| `taker_pays` | `OrderBookAmount` | What taker pays |
| `quality` | `string` | Exchange rate |
| `expiration` | `number?` | Ripple epoch expiration timestamp |
| `domainID` | `string?` | Permissioned domain ID |

### CredentialInfo
**Purpose**: A credential associated with an account (either issued to or by the account).
**Defined in**: `lib/types.ts`
**Stored in**: Not persisted -- fetched from XRPL

| Field | Type | Description |
|-------|------|-------------|
| `issuer` | `string` | Credential issuer's address |
| `credentialType` | `string` | Decoded credential type string |
| `accepted` | `boolean` | Whether the subject has accepted this credential |
| `expiresAtMs` | `number?` | Expiration in JS epoch milliseconds |
| `uri` | `string?` | Optional URI associated with the credential |

### AcceptedCredentialInfo
**Purpose**: Minimal credential reference used in permissioned domain definitions.
**Defined in**: `lib/types.ts`

| Field | Type | Description |
|-------|------|-------------|
| `issuer` | `string` | Credential issuer |
| `credentialType` | `string` | Decoded credential type |

### AmmPoolInfo
**Purpose**: Full AMM pool state for a currency pair.
**Defined in**: `lib/types.ts`
**Stored in**: Not persisted -- fetched from XRPL via `/api/amm/info`

| Field | Type | Description |
|-------|------|-------------|
| `exists` | `boolean` | Whether the pool exists |
| `account` | `string?` | AMM account address |
| `asset1Currency` | `string` | First asset currency code |
| `asset1Issuer` | `string?` | First asset issuer |
| `asset1Value` | `string` | First asset reserve amount |
| `asset2Currency` | `string` | Second asset currency code |
| `asset2Issuer` | `string?` | Second asset issuer |
| `asset2Value` | `string` | Second asset reserve amount |
| `lpTokenCurrency` | `string` | LP token currency (40-char hex starting with "03") |
| `lpTokenIssuer` | `string` | LP token issuer (= AMM account) |
| `lpTokenValue` | `string` | Total LP tokens outstanding |
| `tradingFee` | `number` | Raw fee in units of 1/100,000 (1000 = 1%) |
| `spotPrice` | `string` | Current spot price (asset2/asset1) |
| `auctionSlot` | `AmmAuctionSlot?` | Current auction slot holder |
| `voteSlots` | `AmmVoteSlot[]?` | Fee governance vote slots |
| `asset1Frozen` | `boolean?` | Whether asset1 trust line is frozen |
| `asset2Frozen` | `boolean?` | Whether asset2 trust line is frozen |

### AmmPoolParams
**Purpose**: Simplified AMM pool parameters used for fill estimation math.
**Defined in**: `lib/xrpl/amm-math.ts`

| Field | Type | Description |
|-------|------|-------------|
| `baseReserves` | `BigNumber` | Base currency reserves |
| `quoteReserves` | `BigNumber` | Quote currency reserves |
| `feeRate` | `BigNumber` | `tradingFee / 100_000` as a decimal |

**Relationships**: Derived from `AmmPoolInfo` via `buildAmmPoolParams()`. Returns null if pool doesn't exist, reserves are zero, or either asset is frozen.

### CurrencyOption
**Purpose**: A selectable currency in the trade form dropdowns.
**Defined in**: `lib/hooks/use-trading-data.ts`

| Field | Type | Description |
|-------|------|-------------|
| `currency` | `string` | Currency code |
| `issuer` | `string?` | Issuer address |
| `label` | `string` | Display label (e.g., `"RLUSD (rMx...)"`) |
| `value` | `string` | Encoded as `"currency\|issuer"` for form state |

### CurrencyPair
**Purpose**: Validated base/quote currency pair for order book and trade queries.
**Defined in**: `lib/api.ts`

| Field | Type | Description |
|-------|------|-------------|
| `baseCurrency` | `string` | Base currency code |
| `baseIssuer` | `string \| undefined` | Base issuer (undefined for XRP) |
| `quoteCurrency` | `string` | Quote currency code |
| `quoteIssuer` | `string \| undefined` | Quote issuer (undefined for XRP) |

### PricedLevel
**Purpose**: A price level in the processed order book (used for fill estimation).
**Defined in**: `lib/xrpl/order-book-levels.ts`

| Field | Type | Description |
|-------|------|-------------|
| `price` | `BigNumber` | Price in quote/base |
| `amount` | `BigNumber` | Amount of base currency at this level |
| `total` | `BigNumber` | Total quote currency at this level |
| `account` | `string` | Offer creator's address |

### EstimateFillResult / CombinedFillResult
**Purpose**: Result of simulating an order fill against the order book (and optionally AMM).
**Defined in**: `lib/xrpl/estimate-fill.ts` and `lib/xrpl/estimate-fill-combined.ts`

| Field | Type | Description |
|-------|------|-------------|
| `avgPrice` | `BigNumber` | Volume-weighted average fill price |
| `worstPrice` | `BigNumber` | Price of the worst level touched |
| `slippage` | `BigNumber \| null` | `\|avgPrice - midPrice\| / midPrice * 100` |
| `filledAmount` | `BigNumber` | Amount of base currency actually filled |
| `totalCost` | `BigNumber` | Total cost (buy) or proceeds (sell) in quote |
| `fullFill` | `boolean` | Whether the full requested amount was filled |
| `clobFilled` | `BigNumber` | *(CombinedFillResult only)* Amount filled from CLOB |
| `ammFilled` | `BigNumber` | *(CombinedFillResult only)* Amount filled from AMM |

### TradeFormPrefill
**Purpose**: Pre-fills the trade form when clicking an order book row.
**Defined in**: `app/trade/components/trade-form.tsx`

| Field | Type | Description |
|-------|------|-------------|
| `tab` | `"buy" \| "sell"` | Which tab to activate |
| `price` | `string` | Pre-filled price |
| `amount` | `string` | Pre-filled amount |
| `key` | `number` | Change key to trigger re-render |

### Wallet Adapter Types
**Defined in**: `lib/wallet-adapter/types.ts`

**`WalletAdapter` interface**: The uniform contract for all wallet implementations (seed-based and browser extensions). Defines: `type`, `displayName`, `isAvailable()`, `connect()`, `disconnect()`, `sendPayment()`, `createOffer()`, `cancelOffer()`, `setTrustline()`, `acceptCredential()`, `deleteCredential()`.

**`TxResult`**: `{ hash: string; success: boolean; resultCode?: string }` -- returned by all transaction methods.

**Param types**: `PaymentParams`, `CreateOfferParams`, `CancelOfferParams`, `TrustlineParams`, `AcceptCredentialParams`, `DeleteCredentialParams` -- self-contained parameter objects that do not import from `lib/types.ts` or `lib/xrpl/types.ts`.

### API Request Types
**Defined in**: `lib/xrpl/types.ts`

These are the server-side request body shapes used by API routes:

- `GenerateAccountResponse`: `{ address, seed, publicKey, balance }`
- `TransferRequest`: `{ senderSeed, recipientAddress, issuerAddress?, currencyCode, amount, destinationTag?, network? }`
- `TrustLineRequest`: `{ seed, currency, issuer, limit, network? }`
- `CreateOfferRequest`: `{ seed, takerGets, takerPays, flags?, expiration?, offerSequence?, domainID?, network? }`
- `CancelOfferRequest`: `{ seed, offerSequence, network? }`
- `AcceptCredentialRequest` / `DeleteCredentialRequest`: `{ seed, issuer, credentialType, network? }`
- `ApiError`: `{ error: string }`

## State Management

### localStorage Schema

| Key | Shape | Scope | Purpose |
|-----|-------|-------|---------|
| `xrpl-dex-portal-network` | `"devnet" \| "testnet" \| "mainnet"` | Global | Selected network |
| `xrpl-dex-portal-state-{network}` | `{ wallet: WalletInfo \| null }` | Per-network | Wallet data |
| `xrpl-dex-portal-contacts-{network}` | `Contact[]` | Per-network | Saved contacts |
| `xrpl-dex-portal-domain` | `string` (64-char hex) | Global | Permissioned domain ID |
| `xrpl-dex-portal-domain-enabled` | `"true" \| "false"` | Global | Whether domain mode is active |

### State Flow

1. **Hydration**: On mount, `useLocalStorage` reads from `localStorage` and sets `hydrated: true`. Until hydrated, components should gate rendering to avoid SSR mismatches.

2. **Network switching**: Changing network via `setNetwork()` writes to `xrpl-dex-portal-network` and triggers `useLocalStorage` to re-read `xrpl-dex-portal-state-{newNetwork}` and `xrpl-dex-portal-contacts-{newNetwork}`. The XRPL client singleton in `lib/xrpl/client.ts` disconnects and reconnects to the new network's WebSocket. Extension wallet adapters are disconnected on network switch.

3. **Key-change sync**: `useLocalStorage` detects key changes synchronously (via `prevKey` comparison in render) to avoid a stale-render flicker when the network changes.

4. **Context tree**: `AppStateProvider` (localStorage + network/wallet/contacts) wraps `WalletAdapterProvider` (adapter lifecycle + transaction dispatch). Both expose hooks (`useAppState`, `useWalletAdapter`).

5. **Data fetching**: `useApiFetch` is the generic polling-capable fetch hook. Domain-specific hooks (`useBalances`, `useFetchTrustLines`, `useAccountCredentials`, `useAmmPool`, `useDomainAuthorization`) compose it with URL builders and data extractors. `useFetchMarketData` handles order book + trades + depth via the combined `/api/dex/market-data` endpoint.

6. **Import/Export**: `importState()` writes wallet, contacts, and network to localStorage for a given network, enabling data portability across browser instances.

## XRPL Data Structures

### Ledger Objects Used

- **AccountRoot**: XRP balance (in drops). Read via `account_info`.
- **RippleState**: Trust line state between two accounts. Read via `account_lines`. The sign of `balance` depends on which account is "low" vs "high" in the AccountID sort order.
- **Offer** (BookOffer): Open DEX offer. Read via `book_offers` / `getOrderbook()`. Key fields: `TakerGets`, `TakerPays`, `Account`, `Sequence`, `Flags`, `quality`, `owner_funds`, `taker_gets_funded`, `taker_pays_funded`.
- **AMM**: AMM pool ledger entry. Read via `amm_info`. Contains asset reserves, LP token info, trading fee, auction slot, vote slots.
- **Credential**: On-ledger credential. Read via `account_objects type=credential`. Fields: `Issuer`, `Subject`, `CredentialType` (hex), `Flags` (lsfAccepted = 0x00010000), `Expiration`.
- **PermissionedDomain**: Domain definition with accepted credential list. Read via `ledger_entry`.

### Normalization Pipeline

1. **Raw XRPL `BookOffer`** -> `normalizeOffer()` -> App-level offer shape with decoded amounts (`fromXrplAmount` converts drops to XRP, hex currencies to readable codes)
2. **Raw `account_tx` entries** -> `parseFilledOrders()` / `fetchAndCacheTrades()` -> `FilledOrder[]` / `Trade[]` via `getBalanceChanges()` + `matchesCurrency()` + BigNumber arithmetic
3. **Normalized offers** -> `buildAsks()` / `buildBids()` -> `PricedLevel[]` (sorted, funded amounts preferred, unfunded dropped)
4. **`PricedLevel[]`** -> `estimateFill()` / `estimateFillCombined()` -> Fill estimation with slippage

### Amount Conversion

- `toXrplAmount(DexAmount)`: Converts app-level `DexAmount` to XRPL `Amount` (XRP values become drop strings, issued currencies get hex-encoded codes)
- `fromXrplAmount(Amount)`: Reverse conversion (drop strings become XRP values, hex codes get decoded)

## Currency Encoding

### Standard Codes (3 characters)
3-character ASCII codes (e.g., `"XRP"`, `"USD"`) pass through unmodified. Validated by regex `^[A-Za-z0-9]{3}$`.

### Non-Standard Codes (4-20 characters)
Encoded to 40-character uppercase hex, right-padded with zeros. Each character is converted to its ASCII hex representation. Example: `"RLUSD"` (5 chars) becomes `"524C555344000000..."` (40 hex chars).

### Pre-Encoded Codes (40 hex characters)
Already-encoded hex codes pass through with uppercasing. Validated by length 40 + all hex characters.

### Decoding (`decodeCurrency`)
Strips trailing zero-padding from 40-char hex, converts hex pairs back to ASCII characters. Falls back to returning the raw hex if decoded text contains non-printable characters (outside `0x20-0x7E`).

### Credential Type Encoding
**Distinct from currency encoding.** Uses raw hex encoding without zero-padding: UTF-8 bytes -> uppercase hex. Example: `"KYC"` -> `"4B5943"` (6 hex chars, NOT 40). Server uses `Buffer`, client uses `TextEncoder`.

### LP Token Detection
LP token currencies are 40-char hex starting with `"03"` (reserved prefix by XRPL for AMM LP tokens). Detected by `isLpTokenCurrency()`.

## Data Patterns

### Serialization
- All localStorage values are JSON-serialized via `JSON.stringify`/`JSON.parse`
- All financial values use string representation to avoid floating-point precision loss (compatible with `bignumber.js`)
- XRPL XRP amounts are internally represented in "drops" (1 XRP = 1,000,000 drops) on-chain but converted to human-readable XRP values at the API boundary

### Deduplication
- `deduplicateByHash()`: Generic first-occurrence dedup for any `{ hash: string }` array. Used for trade merging.
- Currency options use a `Set<string>` keyed by `"currency|issuer"` to prevent duplicates from multiple sources (XRP, well-known currencies, user balances, custom currencies)

### Normalization
- All XRPL `BookOffer` objects go through `normalizeOffer()` which flattens PascalCase XRPL fields to snake_case app fields
- Funded amounts (`taker_gets_funded`, `taker_pays_funded`) are preferred over stated amounts throughout the depth aggregation and fill estimation pipeline
- Trade prices are stored with 6 significant digits via `BigNumber.toPrecision(6)`

### Caching
- Server-side trade cache: In-memory `Map`, keyed by `"network:base:baseIssuer:quote:quoteIssuer:domain"`, capped at 50 entries per key, merged with new fetches via dedup + sort + slice
- Rate limit buckets: In-memory `Map` with periodic cleanup (5-minute interval, 10-minute stale eviction)
- XRPL client: Singleton per network, reused across API requests, reconnects automatically if disconnected

### Order Book Classification
The `getOrderbook()` xrpl.js method splits offers into `buy`/`sell` based on the `lsfSell` flag, **not** by currency direction. The app's order book level builders (`buildAsks`, `buildBids`) re-categorize by checking whether `taker_gets` or `taker_pays` matches the base currency, making them safe to use with either the `buy` or `sell` array.

## Gotchas

1. **`seed` field is only present for `type: "seed"` wallets**: Extension wallet `WalletInfo` objects never have a `seed`. All API routes that require a seed will fail for extension wallets -- those wallets use the adapter's `sendPayment`/`createOffer`/etc. methods instead, which sign client-side.

2. **Domain mode localStorage keys are NOT per-network**: Unlike wallet and contact data, `xrpl-dex-portal-domain` and `xrpl-dex-portal-domain-enabled` persist globally. Switching networks does not reset the domain filter, which could cause confusion if the domain doesn't exist on the new network.

3. **`useApiFetch` extractData must return an array**: The hook's type signature is `extractData: (json) => T[]`. Passing a single object instead of wrapping it in an array will break the data flow silently. The `useAmmPool` and `useDomainAuthorization` hooks demonstrate the workaround pattern.

4. **RippleState balance sign convention**: A positive `balance` in XRPL `RippleState` means the "low" account (sorted lexicographically by address) holds the asset. Getting this wrong silently zeroes out balance changes when parsing trade history.

5. **Credential type encoding differs from currency encoding**: Both produce hex strings, but `encodeCredentialType` produces variable-length raw hex while `encodeXrplCurrency` produces fixed 40-character zero-padded hex. Using the wrong function produces valid-looking but semantically wrong hex.

6. **Trade fetch over-fetching**: `fetchAndCacheTrades` requests `limit * 5` transactions from `account_tx` because many transactions won't match the requested currency pair. The constant `TRADES_FETCH_MULTIPLIER = 5` is in `lib/xrpl/constants.ts`.

7. **AMM fill estimation caps at 99% of reserves**: The `AMM_RESERVE_CAP = 0.99` constant in `estimate-fill-combined.ts` prevents consuming more than 99% of AMM reserves to avoid the constant-product asymptote where costs approach infinity.

8. **NetworkData wraps wallet**: The localStorage shape for `xrpl-dex-portal-state-{network}` is `{ wallet: WalletInfo | null }`, not `WalletInfo | null` directly. The `NetworkData` interface in `use-app-state.tsx` is the actual serialized shape.

## Cross-references
- API endpoints using these types: `docs/learnings/api-surface.md` (request/response models per endpoint)
- Business workflows manipulating entities: `docs/learnings/processing-flows.md` (state transitions, validation rules)
- Currency encoding details: `docs/learnings/processing-flows.md` §Currency Encoding
- Wallet adapter types: `docs/learnings/integrations.md` §Wallet Adapter System

## Scan Limitations

- **API route response shapes not formally typed**: The actual JSON structures returned by API routes (e.g., `/api/dex/orderbook`, `/api/accounts/[address]/transactions`) are not defined as TypeScript interfaces. They are inferred from `Response.json()` calls in route handlers and consumed via `extractData` callbacks in hooks.
- **Component-level types not exhaustively scanned**: Some interfaces defined inline in component files (beyond `TradeFormPrefill` and `RecentTrade`) were not individually enumerated. These are local to their component and not part of the shared data model.
- **Extension adapter internal types**: The individual adapter implementations (Crossmark, GemWallet, Xaman, MetaMask Snap) have internal types for their respective browser APIs that were not documented here, as they are adapter-internal details behind the `WalletAdapter` interface.
