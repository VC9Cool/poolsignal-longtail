# PoolSignal

PoolSignal gives researchers a first pass at Solana DEX trading activity. It shows whether observed volume is concentrated among a few addresses and identifies comparable opposite swaps placed close together. The pool detail also displays the base-token mint and freeze authorities retrieved from Solana mainnet.

The [public demo](https://poolsignal-longtail-2026.carelessfish.chatgpt.site) and local viewer open the same timestamped snapshot, so reviewers can explore it without credentials. The [79-second demo video](https://youtu.be/r_etMXn_Znc) shows how to read the score and its evidence. PoolSignal was built on December 3, 2026 for the Long Tail Analytics, Data & Media track.

## Run it locally

Install Node.js 22.14 or newer. There are no runtime package dependencies.

```sh
npm test
npm run dev
```

Open `http://127.0.0.1:4177/`. Filter by pair or pool address, switch from trending to new pools, or rotate the sort order between score, 24-hour volume and pool creation date. Selecting a row gives it a shareable address in the URL. Use **Method** to inspect the rules, or **Solscan** to open the pool account on-chain.

```sh
npm run build
```

The static publishable files are in `dist/`. Keep the `data/` directory beside `index.html` and serve it over HTTP or HTTPS.

## Capture current data

Copy `.env.example` to `.env.local` and insert your own CoinGecko Analyst or Pro API key. Alternatively, set `COINGECKO_API_KEY` in the process environment. The server-side capture sends the key to CoinGecko in its authentication header. It never includes the key in the snapshot or browser build. `SOLANA_RPC_URL` is optional.

```sh
npm run capture
npm run capture -- --pool POOL_ADDRESS --out inspected-pool.json
```

Replace `POOL_ADDRESS` with the Solana pool’s address. Without a pool address, the capture takes eight trending pools and the first four additional new pools returned by CoinGecko. The default output is `web/data/snapshot.json`. The single-pool example writes a separate file. To inspect that pool in the local viewer, provide `--out web/data/snapshot.json` and reload. A failed capture leaves the last snapshot available. An unavailable individual trade feed or mint check is indicated in the viewer.

## How CoinGecko API is used

The Solana pool endpoints select pools and supply pairs, venues, timestamps, market liquidity and 24-hour volume. Trades by pool supply timestamps, sides, transaction identifiers, USD notionals and sender addresses. PoolSignal pages through up to five pages of 300 trades per pool and clips every pool to the same 30-minute window. It shows 24-hour swaps per unique trader separately when those market counts are available. The snapshot retains derived aggregates and the few public addresses shown as evidence.

Data provided by [CoinGecko API](https://www.coingecko.com/en/api). [Trades endpoint](https://docs.coingecko.com/reference/pool-trades-contract-address) and [pool data endpoint](https://docs.coingecko.com/reference/pool-address).

## How Solana is used

The pool and its token accounts are Solana-native addresses. The capture fetches the corresponding base mints from a Solana mainnet RPC with `getMultipleAccounts` and `jsonParsed` encoding. The application reports the slot and shows whether the SPL Token or Token-2022 mint has an active mint authority or freeze authority. The mint controls provide context independently of the activity score. The app links pool and sampled sender addresses to Solscan for inspection.

[Solana `getMultipleAccounts` reference](https://solana.com/docs/rpc/http/getmultipleaccounts).

## Scoring and limitations

| Input | Calculation |
| --- | --- |
| Activity concentration | `round(100 × (0.6 × top-three share + 0.4 × rapid-reversal share))`. Both shares use USD notional attributed to a sender address as the denominator. |
| Top-three share | Share of observed attributed notional accounted for by the three largest sender addresses in the sample. |
| Rapid-reversal share | Notional in matched opposite-side swaps from the same address and distinct transactions, up to five minutes apart. Size variation can be at most 25% of the larger swap, and each swap enters at most one pair. |
| Sample threshold | A complete 30-minute window, evidence that the pool already existed at its start, at least 20 address-attributed swaps and 80% address attribution by sample notional. Pools below the thresholds show an unavailable score. |
| Display bands | Scores below 35 are lower, 35–54 are watch, and 55–100 are elevated. These bands are screening conventions. |

If the cursor cap is reached before the beginning of the window, the app displays the partial evidence and leaves the pool unscored. The New pools view also includes pools that launched during the window. Their observed trades remain visible while their scores stay unavailable. CoinGecko’s reported 24-hour market volume and liquidity are shown separately. The app highlights a gap when sampled notional materially exceeds the 24-hour rollup, because those feeds can update at different times. Addresses can represent aggregators, bots, or several independently managed accounts. Looking at reversals and concentration helps choose a pool to investigate. Inferring intent or identifying coordinated activity requires additional evidence. The captured universe consists of a small set of trending and new pools and is intended to illustrate comparisons within the watchlist.

## Screenshots

Market data and trade samples powered by [CoinGecko API](https://www.coingecko.com/en/api). Mint controls queried from Solana mainnet RPC.

![Pool explorer with the scored Solana pools and observation timestamp](media/01-pool-explorer.png)

![Pool detail with matched swaps, trading volume and on-chain mint controls](media/02-pool-evidence.png)

![Mobile pool detail showing trades from a pool still too new to score](media/03-mobile.png)
