// Predictly — a prediction market for beginners, on the PREDICT pm-AMM
// (Solana devnet). Burner wallet by default: one tap, no install, no signup.
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import "./App.css";
import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { fmtTimeLeft, sortRows, toRow, type MarketRow } from "./markets";
import { APP_NAME, PROGRAM_ID, RPC_URL, USDC_MINT, solscanAccount } from "./config";
import { WalletProvider, useWallet } from "./wallet";

// MarketDetail is code-split out of the first paint: it pulls the trade
// panel + quote helpers, which the market list never needs.
const MarketDetail = lazy(() => import("./MarketDetail"));

type Tab = "live" | "finished";

function WalletBar() {
  const w = useWallet();
  const [copied, setCopied] = useState(false);
  const short = (pk: PublicKey | null) =>
    pk ? `${pk.toBase58().slice(0, 4)}…${pk.toBase58().slice(-4)}` : "—";
  const copyAddress = async () => {
    if (!w.publicKey) return;
    try {
      await navigator.clipboard.writeText(w.publicKey.toBase58());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable — the address is shown in full below */
    }
  };
  const lowSol = (w.balances?.sol ?? 0) < 0.003;
  return (
    <div className="wallet-bar card">
      <div>
        <strong>
          {w.kind === "phantom" ? "Phantom wallet" : "Your play wallet"}
        </strong>{" "}
        <span className="muted mono">{short(w.publicKey)}</span>
        <span className="muted">
          {" "}
          · {w.status === "ready" ? "ready" : w.status}
        </span>
      </div>
      <div className="wallet-balances">
        <span>
          <strong>${(w.balances?.usdc ?? 0).toFixed(2)}</strong> play $
        </span>
        <span>
          <strong>{(w.balances?.sol ?? 0).toFixed(3)}</strong> SOL
        </span>
      </div>
      <div className="wallet-actions">
        {w.kind === "burner" ? (
          <button className="btn small" onClick={w.connectPhantom} disabled={!w.hasPhantom}>
            Connect Phantom (devnet)
          </button>
        ) : (
          <button className="btn small" onClick={w.disconnectPhantom}>
            Switch back to play wallet
          </button>
        )}
        <button className="btn small ghost" onClick={() => void w.refresh()}>
          Refresh
        </button>
      </div>
      {w.error && <p className="error">Wallet: {w.error}</p>}
      {lowSol && w.publicKey && (
        <p className="warn">
          ⚠ Your play wallet needs a little devnet SOL to pay trading fees (free, takes 30
          seconds):{" "}
          <button className="btn small" onClick={copyAddress}>
            {copied ? "Copied ✓" : "Copy my address"}
          </button>{" "}
          then claim at{" "}
          <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">
            faucet.solana.com
          </a>{" "}
          (choose Devnet). The faucet&apos;s own SOL drip is dry right now, so this one manual
          step is needed before your first trade.
        </p>
      )}
      {w.kind === "phantom" && (
        <p className="muted small">Phantom must be switched to the Devnet network to trade here.</p>
      )}
      {!w.hasPhantom && w.kind === "burner" && (
        <p className="muted small">
          No wallet extension needed — this play wallet lives in your browser and is funded
          automatically. It holds play money only.
        </p>
      )}
    </div>
  );
}

function MarketList({
  rows,
  status,
  onSelect,
}: {
  rows: MarketRow[];
  status: string;
  onSelect: (row: MarketRow) => void;
}) {
  const [tab, setTab] = useState<Tab>("live");
  const live = rows.filter((r) => !r.resolved && !r.expired);
  const done = rows.filter((r) => r.resolved || r.expired);
  const shown = tab === "live" ? live : done;
  return (
    <section>
      <div className="tabs">
        <button className={tab === "live" ? "active" : ""} onClick={() => setTab("live")}>
          Live ({live.length})
        </button>
        <button className={tab === "finished" ? "active" : ""} onClick={() => setTab("finished")}>
          Finished ({done.length})
        </button>
      </div>
      <p className="muted small">{status}</p>
      {shown.length === 0 ? (
        <p className="muted">No markets here yet.</p>
      ) : (
        <ul className="market-list">
          {shown.map((r) => (
            <li key={r.pda.toBase58()}>
              <button className="market-row" data-testid="market-row" onClick={() => onSelect(r)}>
                <span className="market-name">
                  {r.name}
                  {r.isStarter && <span className="badge">Starter</span>}
                  {r.resolved && (
                    <span className="badge done">✓ {r.winner?.toUpperCase()} won</span>
                  )}
                </span>
                <span className="market-price">
                  <span className="yes">YES {r.yesPct.toFixed(0)}%</span>
                  <span className="pricebar mini">
                    <span className="pricebar-yes" style={{ width: `${r.yesPct}%` }} />
                  </span>
                </span>
                <span className="muted small">
                  {r.resolved ? "Resolved" : fmtTimeLeft(r.secondsLeft)} · pool ~${r.poolUsdc.toFixed(0)}
                  {r.isStarter && !r.resolved ? " · ⚡ auto-resolves from price" : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Shell() {
  const wallet = useWallet();
  const [rows, setRows] = useState<MarketRow[]>([]);
  const [status, setStatus] = useState("Loading markets…");
  const [selected, setSelected] = useState<MarketRow | null>(null);

  const readOnly = useMemo(
    () => PmAmmClient.readOnly(new Connection(RPC_URL, "confirmed"), PROGRAM_ID, USDC_MINT),
    [],
  );

  // Fetch all markets, then poll every 20s (never faster than 15s), paused
  // while the tab is hidden. On a rate-limit error we back off and retry.
  useEffect(() => {
    let cancelled = false;
    let failures = 0;
    const fetchOnce = async () => {
      if (document.hidden || cancelled) return;
      try {
        const all = await readOnly.fetchAllMarkets();
        if (cancelled) return;
        const now = Math.floor(Date.now() / 1000);
        const sorted = sortRows(all.map(({ publicKey, account }) => toRow(publicKey, account, now)));
        setRows(sorted);
        failures = 0;
        const live = sorted.filter((r) => !r.resolved && !r.expired).length;
        setStatus(`${all.length} markets on devnet · ${live} live · updated just now`);
      } catch (e) {
        if (cancelled) return;
        failures += 1;
        const msg = e instanceof Error ? e.message : String(e);
        setStatus(
          `Market refresh failed (${msg}). ${failures >= 2 ? "Backing off — will retry automatically." : "Retrying…"}`,
        );
      }
    };
    void fetchOnce();
    const id = setInterval(() => {
      // Simple backoff: after 2 failures, only retry every ~60s.
      if (failures >= 2 && Math.random() < 0.66) return;
      void fetchOnce();
    }, 20_000);
    const onVis = () => {
      if (!document.hidden) void fetchOnce();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [readOnly]);

  // Keep the detail view's market fresh when the list refreshes.
  useEffect(() => {
    if (!selected) return;
    const next = rows.find((r) => r.pda.equals(selected.pda));
    if (next && next.account !== selected.account) setSelected(next);
  }, [rows, selected]);

  return (
    <main className="app">
      <header className="hero">
        <h1>{APP_NAME}</h1>
        <p className="tagline">Prediction markets, in plain English.</p>
        <p className="devnet-banner">
          🎮 Play money on Solana devnet — no real money, no real prizes. Built for the Solana
          Perps &amp; Prediction Markets Hackathon.
        </p>
      </header>

      <WalletBar />

      <section className="how card">
        <h2>How it works</h2>
        <ol className="steps">
          <li>
            <strong>1. Get play money</strong>
            <span>Your wallet is ready with 1,000 play dollars. No sign-up, no real money.</span>
          </li>
          <li>
            <strong>2. Pick a market</strong>
            <span>YES means you think it will happen. NO means you think it won&apos;t. The price is the crowd&apos;s odds.</span>
          </li>
          <li>
            <strong>3. Win $1 per token</strong>
            <span>
              When the market ends, 1 winning token = $1. Claim your winnings in one click. Starter
              markets are decided automatically from the real SOL/BTC price — no one picks the winner
              by hand.
            </span>
          </li>
        </ol>
      </section>

      {selected ? (
        <Suspense fallback={<p className="muted">Loading market…</p>}>
          <MarketDetail
            pda={selected.pda}
            initial={selected.account}
            readOnly={readOnly}
            onBack={() => setSelected(null)}
          />
        </Suspense>
      ) : (
        <MarketList rows={rows} status={status} onSelect={setSelected} />
      )}

      <footer className="muted small">
        <p>
          Runs on the PREDICT pm-AMM program{" "}
          <a href={solscanAccount(PROGRAM_ID.toBase58())} target="_blank" rel="noreferrer">
            {PROGRAM_ID.toBase58().slice(0, 8)}… ↗
          </a>{" "}
          on Solana devnet · Prices are set by traders, not by us ·{" "}
          <a href="https://predict-pm-amm.dev/hackathon.md" target="_blank" rel="noreferrer">
            pm-AMM docs ↗
          </a>
        </p>
        <p>Wallet: {wallet.kind === "phantom" ? "Phantom (devnet)" : "in-browser play wallet"}</p>
      </footer>
    </main>
  );
}

export default function App() {
  return (
    <WalletProvider>
      <Shell />
    </WalletProvider>
  );
}
