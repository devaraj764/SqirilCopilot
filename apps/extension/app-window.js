// Sqiril's app pages (an app's window /app/<id>, a file in it /open/<id>, and the Apps pages /apps...) are not for the browser's side panel:
// the Copilot there is the one in the desktop app's own window. The extension's side panel stays closed on these addresses.
const APP_WINDOW = /^http:\/\/127\.0\.0\.1(?::\d+)?\/(?:(?:app|open)\/[a-z0-9][a-z0-9-]*|apps)(?:[/?#]|$)/;
export const isAppWindow = (url) => typeof url === "string" && APP_WINDOW.test(url);
