# Day-3 build — Predictly (Solana Perps & Prediction Markets Hackathon)

Date: 2026-12-03 (UTC 2026-12-02 17:30–17:50). Status: DONE.
Repo: https://github.com/azkaanugrah30-debug/predictly
Live demo: https://azkaanugrah30-debug.github.io/predictly/

## 1. Price-based automatic resolver (the differentiator)

**`resolve-markets.cjs`** — Node CJS, ix.* + sendRawTransaction + HTTP-poll
confirmation (no websockets, like run.cjs). For each starter market in
`starter-markets.json`: fetches SOL/BTC from the CoinGecko PUBLIC API
(`/simple/price`, no key), parses the threshold from the market name
(`"SOL above $72 on 7 Dec?"` → SOL, $72), and resolves via the builder wallet
ONLY if the market has expired. Never resolves before endTs; never resolves
if the price fetch fails. `--dry-run` is the default; `--live` sends.
`--only <marketId>` resolves one market. Every run appends to `resolve-log.json`.

Dry-run 2026-12-02 17:30 UTC (SOL $72.14, BTC $59,391), all 6 correct:
| Market | Ends | Would resolve |
|---|---|---|
| SOL above $72 on 7 Dec? | 7 Dec 16:00 UTC | YES ($72.14 ≥ $72) |
| BTC above $60,000 on 7 Dec? | 7 Dec 16:00 UTC | NO ($59,391 < $60,000) |
| SOL above $75 on 8 Dec? | 8 Dec 16:00 UTC | NO |
| BTC above $58,000 on 8 Dec? | 8 Dec 16:00 UTC | YES ($59,391 ≥ $58,000) |
| SOL above $80 on 8 Dec? | 8 Dec 16:00 UTC | NO |
| BTC above $62,000 on 8 Dec? | 8 Dec 16:00 UTC | NO |

All 6 `not-yet-expired` (118h / 142h left). Live resolution runs after expiry
(7–8 Dec) — a cron or a manual `--live` run. Note: the rule is evaluated at
resolution time, right after endTs, so "price at 7 Dec 16:00 UTC" is the price
when the resolver runs minutes after expiry.

**UI text:** starter markets now show the rule in plain English. `markets.ts`
gains `parsePriceRule()` + `resolveRuleText()`; `MarketDetail` shows a purple
box — *"⚡ Resolves automatically from the SOL price — YES wins if SOL is above
$72 at 7 Dec 16:00 UTC. (Price from CoinGecko at decision time. No one picks
the winner by hand.)"* — only for builder-created markets. List rows show
"⚡ auto-resolves from price". "How it works" step 3 mentions automatic
resolution.

## 2. Deploy to GitHub Pages

- Repo `azkaanugrah30-debug/predictly` (PUBLIC) created via github.py.
- `dist/` (built with `base: './'` so `/assets/*` works under `/predictly/`)
  at repo root + README.md + `app/` source + `resolve-markets.cjs`,
  `create-markets.cjs`, `run.cjs`, `proof.json`, `starter-markets.json`,
  `resolve-log.json`, `screenshots/`, day-1/2/3 notes. No secrets anywhere
  (verified: no `*wallet*.json` in the tree; `devnet-wallet.json` never copied).
- Push via `push-tree` (Git Data API, never `git push`), then enable Pages
  (enable-pages 422s before main exists — expected). Empty repos 409 on blob
  creation ("Git Repository is empty"), so main was seeded first with one
  contents-API `upload` (.nojekyll), then push-tree force-updated main to
  commit `ad3896945b0dbb8f504f297f9ecde2948adeff31`. Remote tree SHA ==
  local tree SHA (`0ce570fa…`, 54 files + 6 dirs). Pages enabled (legacy,
  main, `/`, https enforced). Verified live: first curl 404 (build starting),
  HTTP 200 ~30s later, title "Predictly — simple prediction markets on
  Solana devnet", relative `./assets/*` paths, JS bundle 200, README raw 200.

## 3. README (repo root)

Name + pitch, live demo link, how to run locally, "How CoinGecko API is used"
(resolver), "How Solana is used" (pm-AMM on devnet, burner wallets, one-tap
trading, end-to-end proof link), "What's new vs the pm-AMM reference app"
(beginner UX, one-tap burner, automatic price resolver, our starter markets,
polish), screenshots, CoinGecko attribution, devnet play-money disclaimer.

## 4. Polish

- **Code-split:** `MarketDetail` is now `React.lazy` (own 7.27 kB chunk,
  loaded on demand) and the Solana SDKs are split into a `solana-vendor`
  chunk via `manualChunks`. App chunk: **543.84 kB → 15.16 kB** (gzip 5.95 kB);
  vendor 555.81 kB (gzip 152.01 kB, cached independently). The >500 kB warning
  now applies only to the vendor chunk — unavoidable SDK weight. Build clean.
- **Mobile (375px):** `test-mobile.cjs` PASS on the final build — list +
  detail render, resolver rule visible, zero BN/Buffer errors (the one console
  error is the expected sandbox faucet fetch failure). **Real bug found and
  fixed:** the market list overflowed at 375px (document 468px wide). Cause:
  `.market-list` grid had an implicit `auto` column, which sizes to the
  widest row's max-content. Fix: `grid-template-columns: minmax(0, 1fr)` on
  `.market-list` and `.steps`, `minmax(0, 1fr) auto` on `.market-row`,
  `min-width: 0` + `overflow-wrap: break-word` on `.market-name`. Verified:
  LIST-375 and DETAIL-375 both measure scrollWidth 375. Screenshots:
  `screenshots/list-mobile.png`, `detail-mobile.png`, `list-mobile-rows.png`.
  - Test-harness note: the first mobile run hung ~9 min at exit — `vite
    preview` (spawned via npx) survives SIGTERM and keeps node's event loop
    alive. Fixed by `process.exit()` after the RESULT print in
    `test-mobile.cjs` (same latent issue in `test-app.cjs` — add the same
    guard before reusing it).
- **LP withdrawn:** expired day-1 market 249090764428012 (50 mUSDC locked).
  `withdraw-lp.cjs` — withdraw failed first with `AccountNotInitialized:
  user_yes` (ix.* needs YES/NO ATAs pre-created, same gotcha as ix.swap);
  fixed by creating both ATAs first. Withdraw confirmed
  (`5kCTXahkXPGiey1jDSJy1myHa8gXp7rNYVmwmFVDAmzcgsi16anyaqdGsnD98qc3YcSV5VXCbFPiuhgJe4AfVB5Y`)
  but paid out in YES+NO tokens (49.999999 YES + 50 NO), not USDC — withdrawing
  from an unresolved market returns reserves. Redeemed the pairs via
  `ix.redeemPair` (`5vnnMF58tXkjWQqs7bXYvM9bNNDt77tE7RPQNBkYmqg9XtdK8AczE2DDAM4A2jigPTzatsuAvAXw5mgvFaGYsXQs`):
  **mUSDC 604.560989 → 654.560988** (+49.999999). LP position fully closed.
  Builder wallet now: ~5.27 SOL · 654.56 mUSDC.
- **Faucet SOL drip: STILL DRY** (4th check, fresh wallet
  `9ddcmcmomv8kSNS1Wyg7kTStyU35QmgRG2o6XnQnb8eZ`: 1,000 mUSDC + 0 SOL,
  `solSkipped: "reserve"`). The app's low-SOL hint (copy address +
  faucet.solana.com link) stays necessary.
- **Burner 0-SOL mitigation — options considered:** (a) status quo: hint +
  faucet.solana.com link (what the app does now); (b) fund each burner from
  the builder wallet — needs the builder key in the browser or a server,
  both forbidden (key must never leave the VM; no server in scope); (c) use
  the pm-AMM faucet's SOL drip — dry, checked 4×; (d) a "request SOL" button
  that opens faucet.solana.com pre-filled — same as (a) with one less paste,
  marginal; (e) trade via a fee-payer relayer — needs a server + a funded
  keypair online, out of scope for this hackathon. Recommendation: keep (a).
  A judge who follows the hint gets SOL in ~30 seconds and can then trade;
  the video will show that step. If the pm-AMM drip refills, the hint
  disappears automatically (it only shows when SOL < 0.003).

## NOT done (Day 4)

- Demo video (segmented narration, NEW voice — not Helio/Magnus/Aria/History/
  Serene Bowl). Needs a real browser run for the live trade click-through
  (buy/sell/claim was never tested end-to-end in a browser — sandbox cannot
  sign/submit to devnet).
- Submit prep: submission texts (project name, pitch, CoinGecko role, Solana
  role, links) + a resolver cron/schedule for 7–8 Dec 16:00 UTC (run
  `resolve-markets.cjs --live` shortly after each expiry) so starter markets
  actually resolve before judging.
- Submit 7 Dec (Azka, from his hackathons.solana.com account). Deadline
  9 Dec 04:00 WIB.
