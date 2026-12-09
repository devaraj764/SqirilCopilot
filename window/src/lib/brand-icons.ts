/** Fallback tile colours for services whose favicon can't be loaded. */
export const BRAND_COLORS: Record<string, string> = { slack: "4A154B", sendgrid: "1A82E2", monday: "FF3D57", openai: "10A37F" }

/** The service's own site (its key page's domain, e.g. console.anthropic.com -> anthropic.com), for loading its favicon. */
export function siteOf(keyUrl: string): string {
  try { return new URL(keyUrl).hostname.split(".").slice(-2).join(".") } catch { return "" }
}

/** Favicon from the web, so no logos are bundled. */
export const faviconUrl = (site: string) => `https://www.google.com/s2/favicons?domain=${encodeURIComponent(site)}&sz=64`
