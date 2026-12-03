// Shared config for the Predictly app (devnet only — no mainnet anywhere).
import { PublicKey } from "@solana/web3.js";

export const APP_NAME = "Predictly";
export const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const DEFAULT_RPC = "https://api.devnet.solana.com";
export const REFERENCE_APP = "https://pm-amm-devnet.vercel.app";
/** Builder wallet that created the starter markets (shown with a badge). */
export const BUILDER_WALLET = "HKkPi9mFckX2CT2271oSVoVHA3kGQPwWnL2SAUQoW9UN";

/**
 * RPC override for tests: `?rpc=http://127.0.0.1:8899` lets a local proxy
 * tunnel devnet RPC into a sandboxed browser. Defaults to public devnet.
 */
export function getRpcUrl(): string {
  if (typeof window !== "undefined") {
    const q = new URLSearchParams(window.location.search).get("rpc");
    if (q) return q;
  }
  return DEFAULT_RPC;
}
export const RPC_URL = getRpcUrl();

export const solscanAccount = (addr: string) =>
  `https://solscan.io/account/${addr}?cluster=devnet`;
export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}?cluster=devnet`;
