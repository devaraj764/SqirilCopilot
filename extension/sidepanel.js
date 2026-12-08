const st = document.getElementById("st");
const tok = document.getElementById("tok");
async function refresh() {
  const { connected, lastError } = await chrome.storage.session.get(["connected", "lastError"]);
  const { token } = await chrome.storage.local.get("token");
  st.textContent = connected ? "Connected to Sqiril" : token ? (lastError || "Paired, connecting…") : "Not paired";
  st.className = "s " + (connected ? "ok" : "no");
}
document.getElementById("save").onclick = async () => {
  await chrome.storage.local.set({ token: tok.value.trim() });
  setTimeout(refresh, 800);
};
chrome.storage.onChanged.addListener(refresh);
refresh();
setInterval(refresh, 1500);
