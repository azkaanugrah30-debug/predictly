# Day-2 build — Predictly (Solana Perps & Prediction Markets Hackathon)

Date: 2026-12-02. Status: DONE. App builds clean, renders against REAL devnet data, zero BN/Buffer errors.

## What was built

App name: **Predictly** — "Prediction markets, in plain English."
Stack: Vite 8 + React 19 + TS, exactly one @solana/web3.js@1.99.0, Buffer polyfill first via polyfills.ts + dynamic App import (unchanged from day-1 scaffold).

### Files (~/workspace/predict-market/app/src/)
- **App.tsx** (rewritten) — header + devnet banner, wallet bar, 3-step "How it works", market list with Live (526) / Finished (2,881) tabs, polling every 20s (never faster than 15s), paused while tab hidden, backoff on RPC errors.
- **MarketDetail.tsx** (new) — YES/NO price bar, positions, buy/sell panel, claim box. Quotes ONLY from kit-exact `quoteSwap`/`minOutput` (pm-amm-helpers.ts) — never hand-rolled. Supports usdcToYes, usdcToNo, yesToUsdc, noToUsdc. Shows fee, expected out, price per token, balance check. Claim button appears when resolved + user holds winning tokens. Trades via `client.send.swap` (auto-creates YES/NO token accounts).
- **wallet.tsx** (new) — burner wallet DEFAULT (useBurnerWallet), Phantom (devnet) secondary via `window.solana`, silent reconnect if previously approved.
- **config.ts** (new) — program/mint constants, `?rpc=` override for tests (defaults to public devnet RPC), Solscan links.
- **markets.ts** (new) — decodeName, fmtTimeLeft, sortRows, starter-market badge (authority === builder wallet).
- **App.css** (rewritten, dark theme) + **index.css** (minimal base).
- **useBurnerWallet.ts** (patched, 2 fixes) — (1) `.catch` on the `ensureFunded` call (known kit bug: unhandled rejection on network failure); (2) "empty" now means sol===0 AND usdc===0 (was OR — every fresh burner showed a red error because the faucet SOL drip is dry).
- **index.html** — title "Predictly — simple prediction markets on Solana devnet".

### Scripts (~/workspace/predict-market/)
- **create-markets.cjs** (new) — creates starter markets with ix.* + sendRawTransaction + HTTP-poll confirmation (no websockets, like run.cjs). RUN — see below.
- **test-app.cjs** (new) — end-to-end render test: local RPC proxy (127.0.0.1:8899 → api.devnet.solana.com, with CORS incl. `solana-client` header), pre-funded test burner seeded into localStorage, `vite preview`, Playwright list + detail, screenshots, BN/Buffer assertion.

## Starter markets (created 2026-12-02 15:34 UTC, 50 mUSDC liquidity each, 50/50 seed)

Prices at creation (CoinGecko public API, no key): SOL $71.89, BTC $59,481.

| Market | Ends (UTC) | ID | URL |
|---|---|---|---|
| SOL above $72 on 7 Dec? | 7 Dec 16:00 | 37041742494440 | https://pm-amm-devnet.vercel.app/market/37041742494440 |
| BTC above $60,000 on 7 Dec? | 7 Dec 16:00 | 174562168732725 | https://pm-amm-devnet.vercel.app/market/174562168732725 |
| SOL above $75 on 8 Dec? | 8 Dec 16:00 | 42396038319710 | https://pm-amm-devnet.vercel.app/market/42396038319710 |
| BTC above $58,000 on 8 Dec? | 8 Dec 16:00 | 196518480613074 | https://pm-amm-devnet.vercel.app/market/196518480613074 |
| SOL above $80 on 8 Dec? | 8 Dec 16:00 | 82591457968194 | https://pm-amm-devnet.vercel.app/market/82591457968194 |
| BTC above $62,000 on 8 Dec? | 8 Dec 16:00 | 236483517879580 | https://pm-amm-devnet.vercel.app/market/236483517879580 |

Full records: `starter-markets.json` (marketId, PDA, createSig, Solscan links).
Builder wallet after creation: **5.2776 SOL · 604.56 mUSDC** (was 5.4444 / 904.56).
Note: expired market 249090764428012 still holds 50 mUSDC as LP — leave for now; withdraw later with `send.withdrawLiquidity` or leave (test money).

## Build / test evidence

- `npm run build`: clean (tsc + vite). Only warnings: Anchor's `fs`/`process` externalized (expected in browser) + chunk >500kB (code-splitting is a Day-3 polish item).
- `node test-app.cjs`: **PASS** (final run, with all fixes). 526 market rows rendered from real devnet data; all 6 starter markets present; detail for "SOL above $72 on 7 Dec?" shows YES 50.0%, quote for 5 mUSDC = 9.51 YES (matches day-1 proof's 9.510989 exactly); zero BN/Buffer console errors. The single console error is the expected sandbox faucet fetch failure (browser has no external network; the proxy only tunnels RPC).
- Screenshots: `screenshots/list.png` (full page, 526 rows), `screenshots/detail.png`, crops `list-top.png`, `detail-top.png`, `list-wallet.png` (post-fix wallet bar: "ready", $1000.00, low-SOL hint visible).
- Test fixes found along the way: (1) proxy needed CORS headers incl. `solana-client` (web3.js header) or the browser blocks every RPC response; (2) test burner gets 0 SOL from the faucet — test now only requires mUSDC.

## Bugs found & fixed (product-relevant)

1. **pm-amm faucet SOL drip is DRY** (solSkipped "reserve", verified 3×). A fresh burner gets 1,000 mUSDC + 0 SOL, so a judge CANNOT trade without SOL for fees. Mitigation in the app: the wallet bar shows a yellow hint with a "Copy my address" button + faucet.solana.com link (Devnet) whenever SOL < 0.003. Re-check the drip on Day 3 — if refilled, the hint disappears automatically.
2. **useBurnerWallet "empty" logic** (`||` → `&&`, see above) — otherwise every fresh burner showed a red "Wallet: faucet unreachable" error even with 1,000 play dollars.

## NOT done (Day 3)

- Price-based automatic resolver (markets currently resolve manually by the creator; the app has no resolve UI — only claim).
- Deploy `dist/` to GitHub Pages + public repo (NOT created yet, per instructions) + README.
- Demo video (segmented narration, NEW voice — not Helio/Magnus/Aria/History/Serene Bowl).
- Polish: code-split the 548kB bundle, mobile check, withdraw the 50 mUSDC LP from expired market 249090764428012.
- Live trade E2E (buy/sell/claim click-through) was NOT tested — the sandbox browser cannot sign/submit to devnet; needs a real browser run (or the demo-video session) before submit.
- Submit 7 Dec (Azka, from his hackathons.solana.com account). Deadline 9 Dec 04:00 WIB.
