// Entry: polyfills FIRST, then the app via dynamic import (so no SDK code
// is evaluated before Buffer exists).
import "./polyfills";
import "./index.css";

async function boot() {
  const [{ default: App }, { StrictMode }, { createRoot }] = await Promise.all([
    import("./App.tsx"),
    import("react"),
    import("react-dom/client"),
  ]);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

boot();
