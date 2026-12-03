// Buffer polyfill — MUST be imported before any Solana SDK import.
// Vite does not provide Node's Buffer global; @solana/web3.js and
// @anchor-lang/core reference Buffer at module scope.
import { Buffer } from "buffer";

if (typeof (globalThis as unknown as { Buffer?: unknown }).Buffer === "undefined") {
  (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
}
