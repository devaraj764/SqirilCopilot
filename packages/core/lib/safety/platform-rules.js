// Sites whose rules limit automation. Only a heads-up for the user: nothing here blocks anything. The list is the feed's (lib/sites/feed.js: the
// Sqiril site's, else the copy Sqiril ships), so a site's changed rules reach people without a new release. The Copilot reads the address of the
// tab you are on and matches it against the list.
import { get as feed } from '../sites/feed.js';

/** The rule for a host such as "www.linkedin.com" (subdomains count), or null. */
export function ruleFor(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
  for (const r of feed().headsUp) if (r.hosts.some((d) => h === d || h.endsWith('.' + d))) return { name: r.name, note: r.note, url: r.url };
  return null;
}
/** The same, for a full address. */
export function ruleForUrl(url) { try { return ruleFor(new URL(url).hostname); } catch { return null; } }
