// Wallet for Predictly: a burner wallet is the DEFAULT (one tap, no install),
// Phantom on devnet is the secondary option.
//
// The burner is a throwaway devnet keypair kept in localStorage, auto-funded
// with 1,000 play dollars (mUSDC) + a little devnet SOL by the pm-AMM faucet.
// DEVNET ONLY — never real money; the secret never leaves the browser.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Connection, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { useBurnerWallet } from "./useBurnerWallet";
import { DEVNET, getBalances, type Balances } from "./burner";
import { PROGRAM_ID, RPC_URL, USDC_MINT } from "./config";

export type WalletKind = "burner" | "phantom";

interface PhantomProvider {
  isPhantom?: boolean;
  publicKey: PublicKey | null;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{ publicKey: PublicKey }>;
  disconnect: () => Promise<void>;
  signTransaction: <T extends Transaction | VersionedTransaction>(tx: T) => Promise<T>;
  signAllTransactions: <T extends Transaction | VersionedTransaction>(txs: T[]) => Promise<T[]>;
}

declare global {
  interface Window {
    solana?: PhantomProvider;
  }
}

export interface WalletState {
  kind: WalletKind;
  /** The wallet currently used for trading (burner by default). */
  publicKey: PublicKey | null;
  client: PmAmmClient | null;
  connection: Connection;
  balances: Balances | null;
  status: "loading" | "funding" | "ready" | "error";
  error: string | null;
  refresh: () => Promise<void>;
  hasPhantom: boolean;
  connectPhantom: () => Promise<void>;
  disconnectPhantom: () => void;
  useBurner: () => void;
  burner: ReturnType<typeof useBurnerWallet>;
}

const WalletCtx = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const connection = useMemo(() => new Connection(RPC_URL, "confirmed"), []);
  const burner = useBurnerWallet({ rpc: RPC_URL });
  const [kind, setKind] = useState<WalletKind>("burner");
  const [phantomKey, setPhantomKey] = useState<PublicKey | null>(null);
  const [phantomError, setPhantomError] = useState<string | null>(null);
  const [phantomBalances, setPhantomBalances] = useState<Balances | null>(null);

  const hasPhantom = typeof window !== "undefined" && !!window.solana?.isPhantom;

  // --- Phantom client (signs via the extension; devnet only) ---
  const phantomClient = useMemo(() => {
    if (!phantomKey || !window.solana) return null;
    const provider = new AnchorProvider(
      connection,
      {
        publicKey: phantomKey,
        signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) =>
          window.solana!.signTransaction(tx),
        signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]) =>
          window.solana!.signAllTransactions(txs),
      },
      { commitment: "confirmed" },
    );
    return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  }, [connection, phantomKey]);

  const activeKey = kind === "phantom" ? phantomKey : burner.publicKey;
  const activeClient = kind === "phantom" ? phantomClient : burner.client;
  const activeBalances = kind === "phantom" ? phantomBalances : burner.balances;

  const refresh = useCallback(async () => {
    if (kind === "phantom") {
      if (phantomKey) setPhantomBalances(await getBalances(connection, phantomKey));
    } else {
      await burner.refresh();
    }
  }, [kind, phantomKey, connection, burner]);

  const connectPhantom = useCallback(async () => {
    const sol = window.solana;
    if (!sol) {
      setPhantomError("No Phantom wallet found in this browser. Install Phantom, or keep using the burner wallet.");
      return;
    }
    try {
      setPhantomError(null);
      const { publicKey } = await sol.connect();
      setPhantomKey(publicKey);
      setPhantomBalances(await getBalances(connection, publicKey));
      setKind("phantom");
    } catch (e) {
      setPhantomError(e instanceof Error ? e.message : "Phantom connect was cancelled.");
    }
  }, [connection]);

  const disconnectPhantom = useCallback(() => {
    window.solana?.disconnect().catch(() => undefined);
    setPhantomKey(null);
    setPhantomBalances(null);
    setKind("burner");
  }, []);

  const useBurner = useCallback(() => setKind("burner"), []);

  // Keep the Phantom pubkey in sync if the user switches accounts in the extension.
  useEffect(() => {
    if (typeof window === "undefined" || !window.solana) return;
    const sol = window.solana;
    // Reconnect silently if the user already approved this site before.
    sol.connect({ onlyIfTrusted: true })
      .then(({ publicKey }) => {
        setPhantomKey(publicKey);
        getBalances(connection, publicKey).then(setPhantomBalances).catch(() => undefined);
      })
      .catch(() => undefined);
    return undefined;
  }, [connection]);

  const value: WalletState = {
    kind,
    publicKey: activeKey,
    client: activeClient,
    connection,
    balances: activeBalances,
    status: kind === "phantom" ? (phantomKey ? "ready" : "loading") : burner.status,
    error: kind === "phantom" ? phantomError : burner.error,
    refresh,
    hasPhantom,
    connectPhantom,
    disconnectPhantom,
    useBurner,
    burner,
  };

  return <WalletCtx.Provider value={value}>{children}</WalletCtx.Provider>;
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletCtx);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}

export { DEVNET };
