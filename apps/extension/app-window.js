// A Sqiril app window (the app on the left, the Copilot on the right) already has its own Copilot, so the extension's side panel
// stays closed there: two Copilots next to each other are one too many. These are the addresses of those windows.
const APP_WINDOW = /^http:\/\/127\.0\.0\.1(?::\d+)?\/(?:app|open)\/[a-z0-9][a-z0-9-]*(?:[/?#]|$)/;
export const isAppWindow = (url) => typeof url === "string" && APP_WINDOW.test(url);
