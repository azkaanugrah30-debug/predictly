// Shared market helpers: decoding, time-left, sorting.
import type { PublicKey } from "@solana/web3.js";
import type { MarketAccount } from "@pm-amm/sdk";
import { marketState } from "./pm-amm-helpers";
import { BUILDER_WALLET } from "./config";

export interface MarketRow {
  pda: PublicKey;
  account: MarketAccount;
  name: string;
  yesPct: number;
  secondsLeft: number;
  expired: boolean;
  resolved: boolean;
  winner: "yes" | "no" | null;
  poolUsdc: number;
  isStarter: boolean;
}

export function decodeName(name: number[]): string {
  return Buffer.from(name).toString("utf8").replace(/\0/g, "").trim();
}

/**
 * Starter-market price rule, parsed from the market name:
 * "SOL above $72 on 7 Dec?" -> { asset: "SOL", threshold: 72 }.
 * Only our starter markets use this naming; other markets return null.
 */
export function parsePriceRule(name: string): { asset: "SOL" | "BTC"; threshold: number } | null {
  const m = /^(SOL|BTC) above \$([\d,]+) on \d+ Dec\?/.exec(name.trim());
  if (!m) return null;
  return { asset: m[1] as "SOL" | "BTC", threshold: Number(m[2].replace(/,/g, "")) };
}

/** "Resolves automatically from the SOL price — YES wins if SOL is above $72 at 7 Dec 16:00 UTC." */
export function resolveRuleText(name: string, endTs: number): string | null {
  const rule = parsePriceRule(name);
  if (!rule) return null;
  const d = new Date(endTs * 1000);
  const day = d.getUTCDate();
  const month = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return (
    `Resolves automatically from the ${rule.asset} price — ` +
    `YES wins if ${rule.asset} is above $${rule.threshold.toLocaleString("en-US")} ` +
    `at ${day} ${month} ${hh}:${mm} UTC.`
  );
}

export function toRow(pda: PublicKey, account: MarketAccount, now = Math.floor(Date.now() / 1000)): MarketRow {
  const st = marketState(account, now);
  return {
    pda,
    account,
    name: decodeName(account.name),
    yesPct: st.price * 100,
    secondsLeft: st.secondsLeft,
    expired: st.expired,
    resolved: st.resolved,
    winner: st.winner,
    poolUsdc: (st.x + st.y) / 1_000_000,
    isStarter: account.authority.toBase58() === BUILDER_WALLET,
  };
}

/** "5d 3h left" / "42m left" / "Ended". */
export function fmtTimeLeft(secondsLeft: number): string {
  if (secondsLeft <= 0) return "Ended";
  const d = Math.floor(secondsLeft / 86400);
  const h = Math.floor((secondsLeft % 86400) / 3600);
  const m = Math.floor((secondsLeft % 3600) / 60);
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m left`;
}

/** Live markets first (soonest ending), finished last (most recently ended). */
export function sortRows(rows: MarketRow[]): MarketRow[] {
  const live = rows.filter((r) => !r.resolved && !r.expired).sort((a, b) => a.secondsLeft - b.secondsLeft);
  const done = rows
    .filter((r) => r.resolved || r.expired)
    .sort((a, b) => b.account.endTs.toNumber() - a.account.endTs.toNumber());
  return [...live, ...done];
}
