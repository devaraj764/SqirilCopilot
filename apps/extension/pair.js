// Pairs this Chrome with the local Sqiril app without copying a token.
// Runs only on the app's own control panel (http://127.0.0.1:<port>), which the core serves with the pairing token in a
// <meta name="sqiril-token"> tag, and only to a browser it let in. The token is read from that page, never from a message.
//  - Not paired yet, and the page is on the default port 17871: pairs by itself.
//  - Already paired with another token (or another app): only when the page's "Pair this Chrome" button is pressed.
//  - Any other port: asks first, since a different local program could be listening there.
// The page sees what happened through attributes on <html>: data-sqiril-extension="ready" and data-sqiril-paired="1".
(() => {
  if (window.__sqirilPair) return; // injected again into an open tab after the extension was loaded
  window.__sqirilPair = true;
  const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.content || "";
  const token = meta("sqiril-token"), port = Number(location.port || 80);
  const ours = location.hostname === "127.0.0.1" && token.length >= 32 && !token.startsWith("__") && String(port) === meta("sqiril-port");
  if (!ours) return;
  const DEFAULT_PORT = 17871;
  const root = document.documentElement;
  root.dataset.sqirilExtension = "ready";

  const pair = async () => {
    await chrome.storage.local.set({ token, port });
    root.dataset.sqirilPaired = "1";
    window.postMessage({ type: "sqiril-paired" }, location.origin);
  };

  chrome.storage.local.get(["token", "port"]).then(async (s) => {
    if (s.token === token && (s.port ?? DEFAULT_PORT) === port) { root.dataset.sqirilPaired = "1"; return; }
    if (!s.token && port === DEFAULT_PORT) await pair();
  });

  window.addEventListener("message", async (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.type !== "sqiril-pair") return;
    if (port !== DEFAULT_PORT && !window.confirm(`Pair Chrome with the Sqiril app on port ${port}? Only do this if you started Sqiril Copilot on that port.`)) return;
    await pair();
  });
})();
