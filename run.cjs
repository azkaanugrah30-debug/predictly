// Day-1 proof script — full pm-AMM cycle on Solana devnet WITHOUT websocket.
// Why not the stock quickstart: this VM's egress proxy breaks wss
// (web3.js confirmTransaction -> "ws error: write EPROTO ... wrong version
// number"), so every sendAndConfirm throws TransactionExpiredTimeoutError
// even when the tx lands. This script sends with sendRawTransaction and
// confirms by polling getSignatureStatuses over plain HTTPS.
//
// Flow: SOL gate -> create market (360s) -> buy YES (kit-exact quote) ->
// wait for expiry -> resolve YES -> claim winnings -> write proof.json
//
// Needs: devnet-wallet.json funded with >= 0.05 SOL (fees) + >= 55 mUSDC.
// Get SOL at https://faucet.solana.com (public RPC airdrop is closed, the
// pm-amm faucet's SOL drip is dry: solSkipped "reserve").
//   node run.cjs
const fs = require("fs");
const {
  Connection,
  Keypair,
  PublicKey,
  LAMPORTS_PER_SOL,
  Transaction,
  ComputeBudgetProgram,
} = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
} = require("@solana/spl-token");
const { PmAmmClient, randomU48, CU } = require("@pm-amm/sdk");
const { capitalPhi, i80f48ToNumber, phi } = require("@pm-amm/sdk/math");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const APP = "https://pm-amm-devnet.vercel.app";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = process.env.WALLET || "./devnet-wallet.json";
const DURATION_SECS = 360;
const DEPOSIT_USDC = 50;
const BUY_USDC = 5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---- HTTP-poll confirmation (no websocket) ----
async function confirmSig(conn, sig, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st) {
      if (st.err) throw new Error(`tx ${sig} failed on-chain: ${JSON.stringify(st.err)}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")
        return st;
    }
    await sleep(2000);
  }
  throw new Error(`confirm timeout ${timeoutMs}ms for ${sig}`);
}

async function sendTx(conn, kp, ixs, label) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = kp.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
  tx.sign(kp);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  log(`${label} sent: ${sig}`);
  await confirmSig(conn, sig);
  log(`${label} confirmed`);
  return sig;
}

async function ensureAtaIx(conn, payer, owner, mint) {
  // allowOwnerOffCurve=true: PROTOCOL_DAO is a PDA (off-curve); without it
  // getAssociatedTokenAddressSync throws TokenOwnerOffCurveError.
  const ata = getAssociatedTokenAddressSync(mint, owner, true);
  if (await conn.getAccountInfo(ata)) return null;
  return createAssociatedTokenAccountInstruction(payer, ata, owner, mint);
}

// ---- kit-exact quote (ported verbatim from predict-pm-amm.dev/helpers/pm-amm-helpers.ts) ----
const FEE_BPS = 200;
const Z_CLAMP = 5.9;
const nowSecs = () => Math.floor(Date.now() / 1000);
function marketState(m, now = nowSecs()) {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const secondsLeft = Math.max(endTs - now, 0);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale;
  const y = i80f48ToNumber(m.reserveNo) * scale;
  const winner = m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : null;
  const price = winner ? (winner === "yes" ? 1 : 0) : lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return { x, y, lEff, price, secondsLeft, expired: secondsLeft === 0, resolved: m.resolved, winner };
}
const base = (u) => u * capitalPhi(u) + phi(u);
function solveU(f, target, increasing) {
  let lo = -40, hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
const xFromY = (y, L) => y - L * solveU(base, y / L, true);
const yFromX = (x, L) => {
  const u = solveU((v) => base(v) - v, x / L, false);
  return x + u * L;
};
function curveOut(s, dir, dIn) {
  const { x, y, lEff: L } = s;
  const clampZ = (z) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (dir) {
    case "usdcToYes": return dIn + (x - xFromY(y + dIn, L));
    case "usdcToNo": return dIn + (y - yFromX(x + dIn, L));
    case "yesToUsdc": return y - L * base(clampZ((y - x - dIn) / L));
    case "noToUsdc": { const z = clampZ((y - x + dIn) / L); return x - L * (base(z) - z); }
    case "yesToNo": return y - yFromX(x + dIn, L);
    case "noToYes": return x - xFromY(y + dIn, L);
  }
}
function quoteSwap(m, direction, amountIn, now = nowSecs()) {
  const s = marketState(m, now);
  if (s.resolved || s.expired) throw new Error("market is resolved or expired: no swaps");
  const usdcIn = direction === "usdcToYes" || direction === "usdcToNo";
  const usdcOut = direction === "yesToUsdc" || direction === "noToUsdc";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10000) : 0;
  const gross = Math.max(Math.floor(curveOut(s, direction, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10000) : 0;
  const out = gross - feeOut;
  return { out, fee: feeIn + feeOut, avgPrice: amountIn > 0 ? out / amountIn : 0 };
}
const minOutput = (q, slippageBps = 100) => Math.floor((q.out * (10000 - slippageBps)) / 10000);

async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0;
  }
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const me = kp.publicKey;
  log("wallet", me.toBase58());
  const sol = await conn.getBalance(me);
  const usdc = await usdcBalance(conn, me);
  log(`balance ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL · ${usdc} mUSDC`);
  if (sol < 0.05 * LAMPORTS_PER_SOL) {
    console.error(
      `\nBLOCKED: wallet has < 0.05 SOL for fees.\n` +
      `  Get devnet SOL at https://faucet.solana.com (paste ${me.toBase58()})\n` +
      `  then re-run: node run.cjs\n` +
      `  (public RPC airdrop is closed; pm-amm faucet SOL drip is dry: solSkipped "reserve")\n`,
    );
    process.exit(2);
  }
  if (usdc < DEPOSIT_USDC + BUY_USDC) {
    console.error(`\nBLOCKED: need >= ${DEPOSIT_USDC + BUY_USDC} mUSDC, have ${usdc}. Claim the pm-amm faucet first.`);
    process.exit(2);
  }

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  const proof = { wallet: me.toBase58(), rpc: RPC, programId: PROGRAM_ID.toBase58() };

  // 1. create market (360s, 50/50, 50 mUSDC liquidity)
  const marketId = randomU48();
  const market = client.marketPda(marketId);
  const endTs = Math.floor(Date.now() / 1000) + DURATION_SECS;
  const name = `Day-1 proof ${new Date().toISOString().slice(0, 16)}`;
  const createIxs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY })];
  createIxs.push(await client.ix.initializeMarket({
    authority: me, marketId, endTs, name, initialPriceBps: 5000,
  }));
  const colAta = await ensureAtaIx(conn, me, me, USDC_MINT);
  if (colAta) createIxs.push(colAta);
  createIxs.push(await client.ix.depositLiquidity({
    signer: me, market, amount: DEPOSIT_USDC * 1_000_000,
  }));
  proof.createSig = await sendTx(conn, kp, createIxs, "createMarket");
  proof.marketId = marketId;
  proof.marketPda = market.toBase58();
  proof.marketUrl = `${APP}/market/${marketId}`;
  proof.endTs = endTs;
  log(`market ${proof.marketPda}  id ${marketId}`);
  log(`open it: ${proof.marketUrl}`);

  // 2. buy YES with 5 mUSDC (kit-exact quote)
  let m = await client.fetchMarket(market);
  const st0 = marketState(m);
  log(`YES price before buy: ${(st0.price * 100).toFixed(2)}%`);
  const q = quoteSwap(m, "usdcToYes", BUY_USDC * 1_000_000);
  const minOut = minOutput(q, 100);
  log(`quote: out ${q.out} raw YES, fee ${q.fee}, minOutput ${minOut} (1% slippage)`);
  const yesMint = client.yesMint(market);
  const noMint = client.noMint(market);
  const swapIxs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY })];
  for (const [owner, mint] of [[me, yesMint], [me, noMint], [me, USDC_MINT]]) {
    const ix = await ensureAtaIx(conn, me, owner, mint);
    if (ix) swapIxs.push(ix);
  }
  const { PROTOCOL_DAO } = require("@pm-amm/sdk");
  const daoAta = await ensureAtaIx(conn, me, PROTOCOL_DAO, USDC_MINT);
  if (daoAta) swapIxs.push(daoAta);
  swapIxs.push(await client.ix.swap({
    signer: me, market, direction: "usdcToYes",
    amountIn: BUY_USDC * 1_000_000, minOutput: minOut, creatorAuthority: me,
  }));
  proof.swapSig = await sendTx(conn, kp, swapIxs, "swap usdcToYes");
  await sleep(1000);
  m = await client.fetchMarket(market);
  const yesBal = await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(yesMint, me));
  proof.yesBought = yesBal.value.uiAmountString;
  log(`bought ${proof.yesBought} YES for ${BUY_USDC} mUSDC -> YES now ${(marketState(m).price * 100).toFixed(2)}%`);

  // 3. wait for expiry, then resolve YES
  log(`waiting for expiry (~${DURATION_SECS}s)...`);
  while (marketState(await client.fetchMarket(market)).secondsLeft > 0) await sleep(15000);
  log("market expired, resolving YES");
  proof.resolveSig = await sendTx(conn, kp, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    await client.ix.resolveMarket({ signer: me, market, side: "yes" }),
  ], "resolveMarket YES");

  // 4. claim winnings (1 mUSDC per YES token)
  proof.claimSig = await sendTx(conn, kp, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    await client.ix.claimWinnings({ signer: me, market }),
  ], "claimWinnings");
  const usdcAfter = await usdcBalance(conn, me);
  proof.usdcAfterClaim = usdcAfter;
  log(`mUSDC after claim: ${usdcAfter} (was ${usdc} before; ${DEPOSIT_USDC} still locked as LP)`);
  proof.solscanMarket = `https://solscan.io/account/${proof.marketPda}?cluster=devnet`;
  proof.solscanCreateTx = `https://solscan.io/tx/${proof.createSig}?cluster=devnet`;
  proof.solscanSwapTx = `https://solscan.io/tx/${proof.swapSig}?cluster=devnet`;
  proof.solscanResolveTx = `https://solscan.io/tx/${proof.resolveSig}?cluster=devnet`;
  proof.solscanClaimTx = `https://solscan.io/tx/${proof.claimSig}?cluster=devnet`;
  fs.writeFileSync("./proof.json", JSON.stringify(proof, null, 2));
  log("FULL CYCLE DONE — proof written to proof.json");
  console.log(JSON.stringify(proof, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
