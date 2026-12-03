# Day-1 proof — Solana Perps & Prediction Markets hackathon (PREDICT pm-AMM)

Date: 2 Dec 2026, ~22:15–22:40 WIB (15:15–15:40 UTC). Workdir: `~/workspace/predict-market/`
Product direction: beginner-friendly prediction-market app built ON TOP of the
PREDICT pm-AMM (existing Anchor program — no Rust written). Devnet only.

## Verdict: GO — full end-to-end on-chain cycle PROVEN (2 Dec 22:31 WIB)

`node run.cjs` exit 0 in 370s. Full cycle: create market → buy YES → wait for
expiry → resolve YES → claim winnings. Proof in `~/workspace/predict-market/proof.json`.

- Wallet `HKkPi9mFckX2CT2271oSVoVHA3kGQPwWnL2SAUQoW9UN`: balance at run start
  **5.4722 SOL · 950 mUSDC**. (Azka claimed 0.5 SOL at faucet.solana.com on his
  iPad, verified via RPC; the cloud browser's Environment-2 attempt also landed
  ~5 SOL before it was closed — total ~5.47 SOL. More than enough: each market
  costs ~0.05 SOL.)
- Market **208584991953836**, PDA `HcumA8PPcBvaHVkL9ZeULYExJFHkpwT3fRKaVa1bGjFC`,
  URL https://pm-amm-devnet.vercel.app/market/208584991953836
  - create tx `4FooHsbknowx8J7JVoHCnUVNB5gD89E9btST6Fs8aX1T32qGuuPa9hnUgnESCxr7KrG8QLeU7ZdaFRgv7YTNVAqt`
- Buy: **9.510989 YES for 5 mUSDC**, YES price 50.00% → 53.04%
  - swap tx `to6qTLsqrmnX7JUqh1Q7Cjf4HTzc18uWQGop1t9jrXnGZvuHQZw21vvCq36BNrpiNaG1unmRthJFVv8Cg3U3i4L`
- Resolve YES tx `2TNzzGzTqo6sjegDKBNRwt2G55fAvDD6pt82kyhDW5xVWiBG1vbh285uWGuAa341buyuCRBP2qyf4eA9XSYyjTjm`
- Claim tx `45L756PSN35zmqniuBYKzRXs9f4jT2XhFnk4yKK2GjDh4ZRMxymFDQMPivhtGjjaQhVMfTiCz6TifbxKJdB2cU9c`
- mUSDC after claim: **904.560989** (was 950; 50 still locked as LP in this market).
- Solscan: https://solscan.io/account/HcumA8PPcBvaHVkL9ZeULYExJFHkpwT3fRKaVa1bGjFC?cluster=devnet

One bug found and fixed on the way (first run 22:24 WIB failed at the swap
step): `ensureAtaIx` in `run.cjs` called `getAssociatedTokenAddressSync(mint,
owner)` without `allowOwnerOffCurve` — the PROTOCOL_DAO fee account is a PDA
(off-curve) so it threw `TokenOwnerOffCurveError`. Fix: pass `true` as the
third argument. First run still proved market creation (market 249090764428012,
PDA `8TTTwk9Ao1icz1PJ9cNqfezkGnakHFVPHydWARuCCJVd`, now expired with 50 mUSDC
locked as LP — withdraw later or leave it, test money).

## What was PROVEN (with evidence)

1. **Network + toolchain OK.** Node v24.22.1, npm 10.9.4. `curl` to
   `predict-pm-amm.dev` → 200; devnet RPC `getHealth` → `{"result":"ok"}`.
   `npm install` of the quickstart deps: 81 packages, exit 0.
2. **Faucet mUSDC works.** Builder wallet
   `HKkPi9mFckX2CT2271oSVoVHA3kGQPwWnL2SAUQoW9UN` claimed 1,000 mUSDC.
   Tx `2PiTtp21XvU51TwQDzRHGUrdfjVHPDZC36GehSi6ifdr4Vjz9ez4WCAf9EkQS5aGvahi2GEkRKsKvULDmnNrTpXV`
   is **finalized, err: null**; ATA `82KZWWbpEJz5PxKg8q7Q9YH9YAFHDTe6EST7jccZDXiH`
   holds exactly 1,000,000,000 raw = 1000.0 mUSDC (verified via
   `getTokenAccountsByOwner` + `getTransaction`).
3. **Program is live and busy on devnet.** Read-only smoke test
   (`read-smoke.cjs`, `PmAmmClient.readOnly` + `fetchAllMarkets`):
   **3,379 markets total — 513 live (unresolved + unexpired), 2,429 resolved.**
   (Brief said "~46 test markets" — stale; reality is 3,379.)
   Sample live market `1cV3BwchMbUg65hRRLTEviAWFRzARz5G4CEAwfiX6a9`
   "MSFTx above $500 at Dec 4 21:00 UTC?" — reserves decode, rescaled YES
   price 69.20% via the kit's `marketState` math. SDK account decoding works.
4. **App scaffold builds and runs in a real browser.**
   `~/workspace/predict-market/app/` — Vite 8 + React + TS, SDK installed,
   **exactly one copy of `@solana/web3.js@1.99.0`** (`npm ls`, all deduped),
   Buffer polyfill in `src/polyfills.ts` imported first + dynamic `App`
   import, kit files copied verbatim (`pm-amm-helpers.ts`, `burner.ts`,
   `useBurnerWallet.ts`). `npm run build` (`tsc -b && vite build`) → **exit 0**.
   Playwright (Chromium, `vite preview` on localhost:8130) loaded the built
   app: heading renders, burner hook creates a burner address
   (`euSEzkNXEb2nE9d1NWsMbBTLk5Yf1pa9SnPTPdcJpnB`), **zero BN / Buffer
   errors**. Only failures are the expected sandbox ones: RPC requests fail
   with `net::ERR_TUNNEL_CONNECTION_FAILED` (sandbox Chromium has no external
   network) and the app shows them as text ("market fetch failed: Failed to
   fetch") instead of crashing.
5. **Full-cycle script is written and gated.** `run.cjs` (patched quickstart)
   implements create → buy YES (kit-exact quote) → wait for expiry → resolve
   → claim, with HTTP-poll confirmations. It exits **code 2** at the SOL gate
   with a clear message. `node --check` clean.

## What FAILED (verbatim)

1. Stock quickstart `node index.cjs` — died in `ensureUsdc` at
   `conn.confirmTransaction(body.signature, "confirmed")`:
   `TransactionExpiredTimeoutError: Transaction was not confirmed in 30.00 seconds. It is unknown if it succeeded or failed. Check signature 2PiTtp21…`
   Root cause is NOT the faucet: the faucet tx **had already landed**
   (finalized, 1000 mUSDC in wallet). Cause is this VM's egress proxy
   breaking **wss**: 30× `ws error: write EPROTO …:wrong version number`
   before the timeout. `web3.js` confirm/subscribe uses websocket; plain
   HTTPS JSON-RPC works fine. Workaround (implemented in `run.cjs`):
   `sendRawTransaction` + poll `getSignatureStatuses` over HTTPS. Note: the
   same breakage affects ANY Node script using `sendAndConfirm` from this VM;
   the browser app is unaffected (real browsers have normal network).
2. Devnet SOL — all sources dry (see below). Builder wallet SOL = 0.

## The SOL blocker (exact facts)

- pm-AMM faucet (`POST https://pm-amm-devnet.vercel.app/api/faucet`):
  first claim returned mUSDC only. A second claim for the same wallet:
  `{"error":"This wallet already used the faucet — try again in 58 min"}`.
  A brand-new test wallet claimed and got
  `{"ok":true,"signature":"4LApx8s…","amount":1000,"sol":0,"solSkipped":"reserve"}` —
  **the SOL drip is globally skipped with reason `"reserve"`** (not per-wallet).
  The faucet's own wallet `EftrgEw3B744jSihxjrWcX7pW7Y6WTxBJw7RhrGbU2vi`
  holds only ~0.375 SOL, so the drip is preserving its reserve. It will not
  resume until the organisers refill it.
- Public RPC airdrop (`requestAirdrop`): `410 Gone: {"jsonrpc":"2.0","error":
  {"code": 410, "message": "The RPC faucet is closed on this cluster. Request
  test SOL at https://faucet.solana.com"}}`.
- Remaining route: **https://faucet.solana.com** — needs a real browser
  (Cloudflare/captcha). A subagent cannot do it; the parent agent's browser
  or Azka's iPad can. Only ~0.05–0.2 SOL is needed (fees for the whole cycle).

## Exact retry — DONE 2 Dec 22:31 WIB (see Verdict above)

`node run.cjs` ran clean on the second attempt after the DAO-ATA fix; `proof.json`
holds marketId / marketPda / 4 signatures / Solscan links. Re-running creates a
fresh 360s market each time (~0.05 SOL + 50 mUSDC per run).

## Gotchas confirmed first-hand (for day-2)

- **Never trust `confirmTransaction` from this VM** — use the HTTP-poll
  `confirmSig` in `run.cjs` for every Node-side send. `send.*` (provider
  `sendAndConfirm`) throws the 30s timeout even on success; `run.cjs` uses
  `ix.*` builders + manual `sendRawTransaction` instead.
- **Quote with the kit helpers only** (`pm-amm-helpers.ts`, copied verbatim
  into `run.cjs` and `app/src/`). Stored reserves are stale (`lastAccrualTs`);
  quoting them raw over-promises 15–80% and fails with `SlippageExceeded 6007`.
- **`ix.swap` needs YES + NO ATAs pre-created** (plus DAO + creator collateral
  ATAs); `send.swap` does this automatically, `ix.*` does not — `run.cjs`
  builds them via `ensureAtaIx`.
- **Burner hook has an unhandled rejection on network failure**: `useBurnerWallet`
  calls `ensureFunded(...).then(...)` with no `.catch` — in the sandbox run
  this surfaced as `[pageerror] failed to get balance of account …: TypeError:
  Failed to fetch`. App stays up, but day-2 should wrap it / add a catch in
  our own usage.
- Devnet RPC is rate-limited (429): batch reads, poll ≥15s (kit guidance).
- `bigint: Failed to load bindings, pure JS will be used` — harmless warning.
- Build warnings (non-blocking): `fs`/`process` externalized for browser by
  `@anchor-lang/core` browser build; one chunk >500kB (Solana SDKs — split
  later if needed).
- Faucet cooldown is per-wallet (1 claim/hour). Test wallet
  `6ob8C1ahcRhN5RQ25iPFdATHj55EHMJpquSiacSEgJCs`
  (`devnet-wallet2-test.json`, also 1000 mUSDC, 0 SOL) exists as a spare.

## Files

- `~/workspace/predict-market/run.cjs` — full-cycle proof script (SOL-gated)
- `~/workspace/predict-market/index.cjs` + `package.json` — stock quickstart (reference)
- `~/workspace/predict-market/pm-amm-helpers.ts`, `burner.ts`, `useBurnerWallet.ts` — kit files, verbatim
- `~/workspace/predict-market/read-smoke.cjs`, `airdrop-test.cjs`, `faucet-test2.cjs` — diagnostics
- `~/workspace/predict-market/devnet-wallet.json` — **builder wallet (devnet only; never commit/upload/share; never reuse on mainnet)**
- `~/workspace/predict-market/devnet-wallet2-test.json` — spare test wallet
- `~/workspace/predict-market/app/` — Vite + React + TS scaffold (`npm run build` ✅)

## Day-2 recommendations

1. ~~Unblock SOL first~~ — DONE 22:31 WIB. Proof exists, so the GitHub repo /
   deploy gate is now open (deploy still planned Day 4).
2. Build the real product UI on the proven scaffold — STARTED 22:31 WIB via
   builder subagent (market list/detail, buy/sell with kit-exact quotes,
   burner wallet default, starter markets via create-markets.cjs).
3. Day 3: price-based resolver + polish. Day 4: deploy to GitHub Pages + demo
   video (segmented narration, NEW voice) + README. Submit 7 Dec.
