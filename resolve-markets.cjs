// Predictly — price-based automatic resolver.
// For each starter market in starter-markets.json, fetches the current
// SOL/BTC price from the CoinGecko PUBLIC API (no key), parses the threshold
// from the market name ("SOL above $72 on 7 Dec?" -> asset SOL, threshold 72),
// and resolves the market with the builder wallet IF it has expired.
// NEVER resolves before endTs. NEVER resolves on a failed/stale price fetch.
//
// Same transport rules as run.cjs: NO websockets on this VM (egress proxy
// breaks wss) — sendRawTransaction + getSignatureStatuses polling only.
// NEVER use sendAndConfirm / confirmTransaction here.
//
//   node resolve-markets.cjs --dry-run   (default: print decisions, send nothing)
//   node resolve-markets.cjs --live      (actually resolve expired markets)
//   node resolve-markets.cjs --live --only 37041742494440   (one market, by id)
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
const { PmAmmClient, CU } = require("@pm-amm/sdk");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const WALLET_FILE = process.env.WALLET || "./devnet-wallet.json";
const COINGECKO =
  "https://api.coingecko.com/api/v3/simple/price?ids=solana,bitcoin&vs_currencies=usd";

const DRY_RUN = !process.argv.includes("--live");
const ONLY = (() => {
  const i = process.argv.indexOf("--only");
  return i >= 0 ? process.argv[i + 1] : null;
})();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

/** "SOL above $72 on 7 Dec?" -> { asset: "SOL", threshold: 72 } */
function parsePriceRule(name) {
  const m = /^(SOL|BTC) above \$([\d,]+) on \d+ Dec\?/.exec(name.trim());
  if (!m) return null;
  return { asset: m[1], threshold: Number(m[2].replace(/,/g, "")) };
}

async function fetchPrices() {
  const res = await fetch(COINGECKO, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const body = await res.json();
  const sol = body?.solana?.usd;
  const btc = body?.bitcoin?.usd;
  if (typeof sol !== "number" || typeof btc !== "number") {
    throw new Error(`CoinGecko returned no prices: ${JSON.stringify(body).slice(0, 200)}`);
  }
  return { SOL: sol, BTC: btc };
}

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

async function main() {
  const markets = JSON.parse(fs.readFileSync("./starter-markets.json", "utf8"));
  const now = Math.floor(Date.now() / 1000);
  log(`mode: ${DRY_RUN ? "DRY-RUN (no transactions)" : "LIVE"} · now ${new Date(now * 1000).toISOString()}`);
  const prices = await fetchPrices();
  log(`CoinGecko public API: SOL $${prices.SOL} · BTC $${prices.BTC}`);

  const conn = new Connection(RPC, "confirmed");
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8"))));
  const me = kp.publicKey;
  log("resolver wallet", me.toBase58());
  const solBal = await conn.getBalance(me);
  log(`balance ${(solBal / LAMPORTS_PER_SOL).toFixed(4)} SOL`);

  const provider = new AnchorProvider(conn, new Wallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  const decisions = [];
  for (const spec of markets) {
    if (ONLY && String(spec.marketId) !== String(ONLY)) continue;
    const rule = parsePriceRule(spec.name);
    const market = new PublicKey(spec.marketPda);
    const acct = await client.fetchMarket(market);
    if (!acct) {
      log(`SKIP ${spec.name} — market account not found on-chain`);
      decisions.push({ ...spec, decision: "skip", reason: "account-not-found" });
      continue;
    }
    const endTs = acct.endTs.toNumber();
    const resolved = acct.resolved;
    const winner = acct.winningSide === 1 ? "yes" : acct.winningSide === 2 ? "no" : null;
    if (resolved) {
      log(`DONE ${spec.name} — already resolved: ${winner?.toUpperCase()} won`);
      decisions.push({ ...spec, decision: "already-resolved", winner });
      continue;
    }
    if (now <= endTs) {
      const secsLeft = endTs - now;
      const price = rule ? prices[rule.asset] : null;
      const would = rule ? (price >= rule.threshold ? "YES" : "NO") : "?";
      log(
        `WAIT ${spec.name} — ends ${new Date(endTs * 1000).toISOString()} ` +
          `(${Math.floor(secsLeft / 3600)}h ${Math.floor((secsLeft % 3600) / 60)}m left); ` +
          `current ${rule?.asset} $${price} vs $${rule?.threshold} → would resolve ${would} if it ended now`,
      );
      decisions.push({ ...spec, decision: "not-yet-expired", secondsLeft: secsLeft, price, wouldResolve: would });
      continue;
    }
    // Expired and unresolved: resolve from the price.
    if (!rule) {
      log(`SKIP ${spec.name} — expired but name has no price rule, cannot auto-resolve`);
      decisions.push({ ...spec, decision: "skip", reason: "no-price-rule" });
      continue;
    }
    const price = prices[rule.asset];
    const side = price >= rule.threshold ? "yes" : "no";
    log(
      `RESOLVE ${spec.name} — expired ${new Date(endTs * 1000).toISOString()}, ` +
        `${rule.asset} $${price} ${side === "yes" ? ">=" : "<"} $${rule.threshold} → ${side.toUpperCase()}`,
    );
    if (DRY_RUN) {
      decisions.push({ ...spec, decision: "would-resolve", side, price });
      continue;
    }
    const sig = await sendTx(conn, kp, [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
      await client.ix.resolveMarket({ signer: me, market, side }),
    ], `resolveMarket ${side.toUpperCase()} "${spec.name}"`);
    decisions.push({ ...spec, decision: "resolved", side, price, resolveSig: sig });
    log(`RESOLVED ${spec.name} → ${side.toUpperCase()} (tx ${sig})`);
  }

  fs.writeFileSync(
    "./resolve-log.json",
    JSON.stringify({ ranAt: new Date().toISOString(), dryRun: DRY_RUN, prices, decisions }, null, 2),
  );
  const counts = decisions.reduce((acc, d) => {
    acc[d.decision] = (acc[d.decision] || 0) + 1;
    return acc;
  }, {});
  log("DONE", JSON.stringify(counts));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
