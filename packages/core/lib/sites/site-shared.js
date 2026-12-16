// Keys and thresholds shared by the site-knowledge files (site-packs.js, site-shortcuts.js).
/** "www.YouTube.com:443" -> "youtube.com": the key of a site's folder. */
export const hostKey = (h) => String(h || '').toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '').replace(/[^a-z0-9.-]/g, '').replace(/^\.+|\.+$/g, '');
/** "Find a flight!" -> "find-a-flight" */
export const slug = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
export const VERIFY_AFTER = 2; // successful runs (the one it was learned from included) before a learned flow counts as verified
export const BROKEN_AFTER = 2; // failed runs in a row before a learned flow is set aside until a successful run rewrites it
