// Create 6 beginner-friendly starter markets for the Predictly app.
// Same transport rules as run.cjs: NO websockets on this VM (egress proxy
// breaks wss), so sendRawTransaction + getSignatureStatuses polling only.
// NEVER use sendAndConfirm / confirmTransaction here.
//
// Prices checked 2026-12-02 15:32 UTC (CoinGecko public API, no key):
//   SOL $71.89 · BTC $59,481
// Thresholds sit just above/below current prices so every market is
// genuinely uncertain — no free money either way.
//   node create-markets.cjs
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

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = process.env.WALLET || "./devnet-wallet.json";
const DEPOSIT_USDC = 50;
const APP = "https://pm-amm-devnet.vercel.app";

// End times (UTC): 7 Dec 16:00 and 8 Dec 16:00 2026.
const END_7_DEC = 1796659200;
const END_8_DEC = 1796745600;

const MARKETS = [
  { name: "SOL above $72 on 7 Dec?", endTs: END_7_DEC },
  { name: "BTC above $60,000 on 7 Dec?", endTs: END_7_DEC },
  { name: "SOL above $75 on 8 Dec?", endTs: END_8_DEC },
  { name: "BTC above $58,000 on 8 Dec?", endTs: END_8_DEC },
  { name: "SOL above $80 on 8 Dec?", endTs: END_8_DEC },
  { name: "BTC above $62,000 on 8 Dec?", endTs: END_8_DEC },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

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
  // allowOwnerOffCurve=true: PROTOCOL_DAO is a PDA (off-curve).
  const ata = getAssociatedTokenAddressSync(mint, owner, true);
  if (await conn.getAccountInfo(ata)) return null;
  return createAssociatedTokenAccountInstruction(payer, ata, owner, mint);
}

async function main() {
  const conn = new Connection(RPC, "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const me = kp.publicKey;
  log("wallet", me.toBase58());
  const sol = await conn.getBalance(me);
  const usdcAta = getAssociatedTokenAddressSync(USDC_MINT, me);
  const usdc = Number((await conn.getTokenAccountBalance(usdcAta)).value.uiAmount);
  log(`balance ${(sol / LAMPORTS_PER_SOL).toFixed(4)} SOL · ${usdc} mUSDC`);
  const needSol = MARKETS.length * 0.05;
  const needUsdc = MARKETS.length * DEPOSIT_USDC;
  if (sol < needSol * LAMPORTS_PER_SOL) throw new Error(`need >= ${needSol} SOL, have ${sol / LAMPORTS_PER_SOL}`);
  if (usdc < needUsdc) throw new Error(`need >= ${needUsdc} mUSDC, have ${usdc}`);

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const out = [];
  for (const spec of MARKETS) {
    const marketId = randomU48();
    const market = client.marketPda(marketId);
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY })];
    ixs.push(
      await client.ix.initializeMarket({
        authority: me, marketId, endTs: spec.endTs, name: spec.name, initialPriceBps: 5000,
      }),
    );
    const colAta = await ensureAtaIx(conn, me, me, USDC_MINT);
    if (colAta) ixs.push(colAta);
    ixs.push(
      await client.ix.depositLiquidity({ signer: me, market, amount: DEPOSIT_USDC * 1_000_000 }),
    );
    const sig = await sendTx(conn, kp, ixs, `create "${spec.name}"`);
    const rec = {
      name: spec.name,
      marketId,
      marketPda: market.toBase58(),
      url: `${APP}/market/${marketId}`,
      endTs: spec.endTs,
      endUtc: new Date(spec.endTs * 1000).toISOString(),
      createSig: sig,
      solscan: `https://solscan.io/account/${market.toBase58()}?cluster=devnet`,
    };
    out.push(rec);
    log(`CREATED ${rec.name} -> id ${marketId} ${rec.url}`);
  }

  fs.writeFileSync("./starter-markets.json", JSON.stringify(out, null, 2));
  const solAfter = await conn.getBalance(me);
  const usdcAfter = Number((await conn.getTokenAccountBalance(usdcAta)).value.uiAmount);
  log(`DONE ${out.length} markets. balance now ${(solAfter / LAMPORTS_PER_SOL).toFixed(4)} SOL · ${usdcAfter} mUSDC`);
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
