# Predictly — prediction markets, in plain English

**One-line pitch:** A beginner-friendly prediction market where anyone can bet YES or NO on real-world questions in one tap — no wallet install, no jargon, no real money.

**Live demo:** https://azkaanugrah30-debug.github.io/predictly/

Built for the **Solana Perps & Prediction Markets Hackathon** (1–8 Dec 2026). Play money on Solana devnet only.

![Market list](screenshots/list.png)
![Market detail](screenshots/detail.png)

## What it is

Predictly is a prediction market for people who have never used one. Pick a question — for example *"SOL above $72 on 7 Dec?"* — and buy YES if you think it will happen, NO if you think it won't. The price is the crowd's odds: YES at 70% means traders think it has a 70% chance of happening. When the market ends, **1 winning token = $1**. Claim your winnings in one click.

Starter markets (live on devnet, created 2 Dec 2026, 50 play-$ liquidity each):

| Market | Ends (UTC) | Link |
|---|---|---|
| SOL above $72 on 7 Dec? | 7 Dec 16:00 | https://pm-amm-devnet.vercel.app/market/37041742494440 |
| BTC above $60,000 on 7 Dec? | 7 Dec 16:00 | https://pm-amm-devnet.vercel.app/market/174562168732725 |
| SOL above $75 on 8 Dec? | 8 Dec 16:00 | https://pm-amm-devnet.vercel.app/market/42396038319710 |
| BTC above $58,000 on 8 Dec? | 8 Dec 16:00 | https://pm-amm-devnet.vercel.app/market/196518480613074 |
| SOL above $80 on 8 Dec? | 8 Dec 16:00 | https://pm-amm-devnet.vercel.app/market/82591457968194 |
| BTC above $62,000 on 8 Dec? | 8 Dec 16:00 | https://pm-amm-devnet.vercel.app/market/236483517879580 |

## How it works

1. **Get play money.** Opening the app creates a play wallet in your browser, funded automatically with 1,000 play dollars. No sign-up, no wallet extension, no real money.
2. **Pick a market.** YES means you think it will happen. NO means you think it won't.
3. **Win $1 per token.** Starter markets are decided automatically from the real SOL/BTC price (see below) — no one picks the winner by hand. Winners claim $1 per winning token.

## How CoinGecko API is used

CoinGecko price data decides the winners. The automatic resolver (`resolve-markets.cjs`) fetches the current SOL/BTC price from the CoinGecko **public** API (`/simple/price`, no key needed) after a starter market ends, parses the threshold from the market name (e.g. *"SOL above $72 on 7 Dec?"* → SOL, $72), and resolves the market YES if the price is at or above the threshold, NO if it is below. It never resolves before the market's end time, and never resolves if the price fetch fails. The app also shows each starter market's exact rule in plain English, e.g. *"Resolves automatically from the SOL price — YES wins if SOL is above $72 at 7 Dec 16:00 UTC."*

Price data: [CoinGecko](https://www.coingecko.com/).

## How Solana is used

- **Trading runs on the PREDICT pm-AMM** — an Anchor program on Solana devnet (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`). Markets are on-chain accounts; buying YES/NO, selling, resolving and claiming are all Solana transactions. Quotes come from the pm-AMM's own pricing math (fee-inclusive, 1% slippage), never hand-rolled.
- **One-tap burner wallets.** Each visitor gets an in-browser wallet (keypair in localStorage) auto-funded with 1,000 mock USDC from the pm-AMM faucet — no install, no popups, no network switch. Phantom (devnet) is a second option.
- **Mock USDC on devnet** (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`) is the play money. Everything is devnet: nothing here touches mainnet or real funds.
- **Proven end-to-end on-chain:** the full cycle (create market → buy YES → resolve → claim) was executed on devnet on 2 Dec 2026 — market [208584991953836](https://pm-amm-devnet.vercel.app/market/208584991953836), 9.510989 YES bought for 5 play-$, resolved YES, winnings claimed. See `proof.json` in the repo history and the [Solscan market page](https://solscan.io/account/HcumA8PPcBvaHVkL9ZeULYExJFHkpwT3fRKaVa1bGjFC?cluster=devnet).

## What's new vs the pm-AMM reference app

The pm-AMM program, SDK and reference app (`pm-amm-devnet.vercel.app`) are the hackathon's provided building blocks. Everything below was built during this hackathon (2–3 Dec 2026) and is what this entry adds:

- **Beginner UX in plain English** — a 3-step "How it works", YES/NO explained as "you think it will / won't happen", prices explained as the crowd's odds, and a $1-per-winning-token rule stated everywhere. The reference app assumes you already know prediction markets.
- **One-tap burner wallet as the default path** — visitors trade immediately with zero setup; the reference app expects a connected wallet. Includes fixes for two real bugs found while building: an unhandled rejection when the funding call fails, and a wallet-empty check that wrongly flagged every fresh wallet.
- **Automatic price-based resolver** — starter markets resolve themselves from the live SOL/BTC price (`resolve-markets.cjs`, CoinGecko public API), with the exact rule shown on every market. The reference app leaves resolution entirely manual to the market creator.
- **Our starter markets** — six beginner-friendly price questions with thresholds set just around the real price at creation, so every market is genuinely uncertain.
- **Polish for real users** — live/finished market tabs with 20s polling (paused when the tab is hidden), fee + expected-output quotes before every trade, claim box for winners, mobile layout, and code-split bundles.

## Run it locally

```sh
cd app
npm install
npm run build   # tsc + vite
npm run preview # serves the production build on http://127.0.0.1:4173
```

No API key needed. The app talks to the public Solana devnet RPC (`https://api.devnet.solana.com`). To trade you need a little devnet SOL for fees — the app shows a one-click hint with the faucet link when your play wallet is low on SOL.

The resolver (run after a starter market ends; dry-run by default):

```sh
node resolve-markets.cjs --dry-run   # prints what it would do, sends nothing
node resolve-markets.cjs --live      # actually resolves expired markets
```

## Project layout

- `index.html`, `assets/` — the built app (served by GitHub Pages)
- `app/` — the full source (Vite 8 + React 19 + TypeScript)
- `resolve-markets.cjs` — the automatic price-based resolver
- `create-markets.cjs` — the script that created the six starter markets
- `run.cjs` / `proof.json` — the day-1 end-to-end on-chain proof
- `screenshots/` — list, detail and mobile views

## Disclaimer

🎮 **Play money on Solana devnet — no real money, no real prizes.** All balances are mock USDC and devnet SOL with no monetary value. Prices shown are market prices from CoinGecko for the resolver rule only; this app is not financial advice.
