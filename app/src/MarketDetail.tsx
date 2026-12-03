// Market detail: price bar, buy/sell panel, and the claim button.
//
// Quotes come ONLY from quoteSwap/minOutput in pm-amm-helpers.ts (kit-exact,
// fee-inclusive, 1% slippage). Never quote from stored reserves — they go
// stale and swaps fail with SlippageExceeded. Trades go through send.*,
// which creates the YES/NO token accounts automatically.
import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { MarketAccount, PmAmmClient, SwapDirection } from "@pm-amm/sdk";
import { marketState, minOutput, quoteSwap } from "./pm-amm-helpers";
import { decodeName, fmtTimeLeft, resolveRuleText } from "./markets";
import { BUILDER_WALLET, solscanAccount, solscanTx } from "./config";
import { useWallet } from "./wallet";

type Side = "yes" | "no";
type Mode = "buy" | "sell";

// Raw RPC errors confuse first-time visitors (e.g. "This account may not be
// used to pay transaction fees" when the play wallet has 0 SOL). Show plain
// language instead, and point at the free devnet faucet when SOL is the problem.
function friendlyTradeError(msg: string): { text: string; needsSol: boolean } {
  const m = msg.toLowerCase();
  if (
    m.includes("may not be used to pay transaction fees") ||
    m.includes("insufficient funds") ||
    m.includes("no record of a prior credit")
  ) {
    return {
      text: "Your wallet has no SOL to pay the network fee. Get free devnet SOL below, then try again.",
      needsSol: true,
    };
  }
  return { text: "Trade didn't go through. Please try again.", needsSol: false };
}

async function tokenBalance(
  client: PmAmmClient,
  mint: PublicKey,
  owner: PublicKey,
): Promise<number> {
  const ata = getAssociatedTokenAddressSync(mint, owner, true);
  try {
    const b = await client.connection.getTokenAccountBalance(ata);
    return Number(b.value.uiAmount ?? 0);
  } catch {
    return 0; // no token account yet = 0 tokens
  }
}

export default function MarketDetail({
  pda,
  initial,
  readOnly,
  onBack,
}: {
  pda: PublicKey;
  initial: MarketAccount;
  readOnly: PmAmmClient;
  onBack: () => void;
}) {
  const wallet = useWallet();
  const [market, setMarket] = useState<MarketAccount>(initial);
  const [side, setSide] = useState<Side>("yes");
  const [mode, setMode] = useState<Mode>("buy");
  const [amount, setAmount] = useState("5");
  const [yesBal, setYesBal] = useState(0);
  const [noBal, setNoBal] = useState(0);
  const [txStatus, setTxStatus] = useState<string | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const now = Math.floor(Date.now() / 1000);
  const st = marketState(market, now);
  const name = decodeName(market.name);
  // Starter markets are decided by the automatic price resolver (see
  // resolve-markets.cjs), never by hand. Only show the rule for markets the
  // builder wallet created — other markets resolve however their creator does.
  const isStarter = market.authority.toBase58() === BUILDER_WALLET;
  const ruleText = isStarter ? resolveRuleText(name, market.endTs.toNumber()) : null;
  const yesMint = useMemo(() => readOnly.yesMint(pda), [readOnly, pda]);
  const noMint = useMemo(() => readOnly.noMint(pda), [readOnly, pda]);

  const refreshMarket = useCallback(async () => {
    const m = await readOnly.fetchMarket(pda);
    if (m) setMarket(m);
  }, [readOnly, pda]);

  const refreshPositions = useCallback(async () => {
    if (!wallet.publicKey) return;
    const [y, n] = await Promise.all([
      tokenBalance(readOnly, yesMint, wallet.publicKey),
      tokenBalance(readOnly, noMint, wallet.publicKey),
    ]);
    setYesBal(y);
    setNoBal(n);
  }, [readOnly, yesMint, noMint, wallet.publicKey]);

  // Poll the market (20s, paused while the tab is hidden) + positions.
  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      if (document.hidden || cancelled) return;
      try {
        await refreshMarket();
      } catch {
        /* keep the last good state; the next tick retries */
      }
    };
    void tick();
    const id = setInterval(tick, 20_000);
    const onVis = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refreshMarket]);

  useEffect(() => {
    void refreshPositions();
  }, [refreshPositions, market]);

  // ---- quote (kit-exact, live from the current market state) ----
  const amountNum = Number(amount) || 0;
  const direction: SwapDirection =
    mode === "buy" ? (side === "yes" ? "usdcToYes" : "usdcToNo") : side === "yes" ? "yesToUsdc" : "noToUsdc";
  const amountMicro = Math.floor(amountNum * 1_000_000);
  const quote = useMemo(() => {
    if (amountMicro <= 0) return null;
    try {
      return quoteSwap(market, direction, amountMicro);
    } catch {
      return null;
    }
  }, [market, direction, amountMicro]);

  const myBalance = mode === "buy" ? (wallet.balances?.usdc ?? 0) : side === "yes" ? yesBal : noBal;
  const overBalance = amountNum > myBalance;
  const tradable = !st.resolved && !st.expired;
  const canTrade =
    !!wallet.client && !!wallet.publicKey && tradable && !!quote && amountNum > 0 && !overBalance && !busy;

  const doTrade = async () => {
    if (!wallet.client || !quote) return;
    setBusy(true);
    setTradeError(null);
    setTxSig(null);
    setTxStatus("Sending your trade…");
    try {
      const sig = await wallet.client.send.swap(pda, direction, amountMicro, minOutput(quote));
      setTxSig(sig);
      setTxStatus(mode === "buy" ? `Bought ${quote.out / 1_000_000} ${side.toUpperCase()} tokens.` : `Sold ${amountNum} ${side.toUpperCase()} tokens.`);
      await Promise.all([refreshMarket(), refreshPositions(), wallet.refresh()]);
    } catch (e) {
      console.warn("Trade failed:", e);
      setTradeError(e instanceof Error ? e.message : String(e));
      setTxStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const winningBal = st.winner === "yes" ? yesBal : st.winner === "no" ? noBal : 0;
  const canClaim = !!wallet.client && st.resolved && st.winner !== null && winningBal > 0;

  const doClaim = async () => {
    if (!wallet.client) return;
    setBusy(true);
    setTradeError(null);
    setTxSig(null);
    setTxStatus("Claiming your winnings…");
    try {
      const sig = await wallet.client.send.claimWinnings(pda);
      setTxSig(sig);
      setTxStatus(`Claimed $${winningBal.toFixed(2)} — 1 winning token = $1.`);
      await Promise.all([refreshMarket(), refreshPositions(), wallet.refresh()]);
    } catch (e) {
      console.warn("Claim failed:", e);
      setTradeError(e instanceof Error ? e.message : String(e));
      setTxStatus(null);
    } finally {
      setBusy(false);
    }
  };

  const yesPct = st.price * 100;
  const endDate = new Date(market.endTs.toNumber() * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });

  const friendlyError = tradeError ? friendlyTradeError(tradeError) : null;

  return (
    <div>
      <button className="back" onClick={onBack}>
        ← All markets
      </button>

      <div className="card detail">
        <h2>{name}</h2>
        <p className="muted">
          Ends {endDate} · {fmtTimeLeft(st.secondsLeft)}
          {st.resolved ? ` · Resolved: ${st.winner?.toUpperCase()} won` : ""}
        </p>

        {ruleText && (
          <p className="resolve-rule">
            ⚡ {ruleText}{" "}
            <span className="muted">(Price from CoinGecko at decision time. No one picks the winner by hand.)</span>
          </p>
        )}

        <div className="pricebar" role="img" aria-label={`YES ${yesPct.toFixed(1)} percent`}>
          <div className="pricebar-yes" style={{ width: `${yesPct}%` }} />
          <div className="pricebar-no" style={{ width: `${100 - yesPct}%` }} />
        </div>
        <div className="price-row">
          <span className="yes">
            YES <strong>{yesPct.toFixed(1)}%</strong>
          </span>
          <span className="no">
            NO <strong>{(100 - yesPct).toFixed(1)}%</strong>
          </span>
        </div>
        <p className="muted small">
          The price is the crowd&apos;s guess. YES at 70% means traders think it has a 70% chance of happening.
        </p>

        <div className="positions">
          <span>
            Your YES: <strong>{yesBal.toFixed(2)}</strong>
          </span>
          <span>
            Your NO: <strong>{noBal.toFixed(2)}</strong>
          </span>
          <span>
            Play dollars: <strong>${(wallet.balances?.usdc ?? 0).toFixed(2)}</strong>
          </span>
        </div>

        {canClaim ? (
          <div className="claim-box">
            <p>
              🎉 {st.winner?.toUpperCase()} won! You hold {winningBal.toFixed(2)} winning tokens — worth $
              {winningBal.toFixed(2)}.
            </p>
            <button className="btn primary" onClick={doClaim} disabled={busy}>
              Claim ${winningBal.toFixed(2)}
            </button>
          </div>
        ) : st.resolved ? (
          <p className="muted">This market is resolved. You hold no winning tokens here.</p>
        ) : null}

        {tradable && (
          <div className="trade">
            <div className="seg">
              <button className={side === "yes" ? "active yes-bg" : ""} onClick={() => setSide("yes")}>
                Buy YES
              </button>
              <button className={side === "no" ? "active no-bg" : ""} onClick={() => setSide("no")}>
                Buy NO
              </button>
              <button className={mode === "sell" ? "active" : ""} onClick={() => setMode(mode === "sell" ? "buy" : "sell")}>
                Sell
              </button>
            </div>
            <p className="muted small">
              {mode === "buy"
                ? side === "yes"
                  ? "YES = you think it will happen."
                  : "NO = you think it will NOT happen."
                : `Sell your ${side.toUpperCase()} tokens back for play dollars.`}
            </p>
            <label className="amount-label">
              {mode === "buy" ? "Amount (play $)" : `Amount (${side.toUpperCase()} tokens)`}
              <input
                type="number"
                min="0"
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
              />
            </label>
            <p className="muted small">
              Your balance: {myBalance.toFixed(2)} {mode === "buy" ? "play $" : `${side.toUpperCase()} tokens`}
            </p>

            {quote ? (
              <dl className="quote">
                <div>
                  <dt>Fee (2%)</dt>
                  <dd>${(quote.fee / 1_000_000).toFixed(2)}</dd>
                </div>
                <div>
                  <dt>You receive</dt>
                  <dd>
                    {(quote.out / 1_000_000).toFixed(2)}{" "}
                    {mode === "buy" ? `${side.toUpperCase()} tokens` : "play $"}
                  </dd>
                </div>
                <div>
                  <dt>Price</dt>
                  <dd>
                    {mode === "buy"
                      ? `$${(1 / Math.max(quote.avgPrice, 0.0001)).toFixed(2)} per ${side.toUpperCase()} token`
                      : `$${quote.avgPrice.toFixed(2)} per ${side.toUpperCase()} token`}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="muted small">Enter an amount to see your exact quote.</p>
            )}

            {overBalance && <p className="error">Amount is more than your balance.</p>}
            <button className="btn primary big" onClick={doTrade} disabled={!canTrade}>
              {busy
                ? "Working…"
                : !wallet.client
                  ? "Wallet loading…"
                  : mode === "buy"
                    ? `Buy ${side.toUpperCase()}`
                    : `Sell ${side.toUpperCase()}`}
            </button>
            <p className="muted small">
              1 winning token = $1 when the market ends. Play money on Solana devnet — no real money.
            </p>
          </div>
        )}

        {txStatus && <p className="ok">{txStatus}</p>}
        {txSig && (
          <p className="muted small">
            Transaction:{" "}
            <a href={solscanTx(txSig)} target="_blank" rel="noreferrer">
              view on Solscan ↗
            </a>
          </p>
        )}
        {friendlyError && <p className="error">{friendlyError.text}</p>}
        {friendlyError?.needsSol && (
          <p>
            <a className="btn" href="https://faucet.solana.com" target="_blank" rel="noreferrer">
              Ambil SOL gratis
            </a>
          </p>
        )}

        <p className="muted small">
          Market on-chain:{" "}
          <a href={solscanAccount(pda.toBase58())} target="_blank" rel="noreferrer">
            {pda.toBase58().slice(0, 8)}…{pda.toBase58().slice(-4)} ↗
          </a>
        </p>
      </div>
    </div>
  );
}
