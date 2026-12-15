// Sites whose rules limit automation. Only a heads-up for the user: nothing here blocks anything. The notes follow each site's own published rules
// (checked December 2026); the Copilot reads the address of the tab you are on and matches it against this list.
const SOCIAL = 'Most social networks restrict automated activity and can limit accounts that do it. Check this site\'s terms before letting the Copilot post, follow or message in bulk.';
const RULES = [
  { hosts: ['x.com', 'twitter.com'], name: 'X (Twitter)', url: 'https://help.x.com/en/rules-and-policies/x-automation',
    note: 'X\'s rules prohibit scripting or automating its website and say accounts that do it can be suspended. Use Sqiril to read and draft, and post yourself, or use X\'s official API.' },
  { hosts: ['linkedin.com'], name: 'LinkedIn', url: 'https://www.linkedin.com/help/linkedin/answer/a1341387',
    note: 'LinkedIn does not allow third-party bots or extensions that automate activity on its site, and can restrict or close accounts that use them. Keep to reading and drafting, and avoid bulk invitations or messages.' },
  { hosts: ['reddit.com', 'redd.it'], name: 'Reddit', url: 'https://www.redditinc.com/policies/user-agreement',
    note: 'Reddit limits automated access to its approved API and policies, and can rate-limit or block anything else. Use Sqiril to read and draft, and post yourself.' },
  { hosts: ['facebook.com', 'instagram.com', 'tiktok.com'], name: 'This social network', url: '', note: SOCIAL },
];

/** The rule for a host such as "www.linkedin.com" (subdomains count), or null. */
export function ruleFor(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
  for (const r of RULES) if (r.hosts.some((d) => h === d || h.endsWith('.' + d))) return { name: r.name, note: r.note, url: r.url };
  return null;
}
/** The same, for a full address. */
export function ruleForUrl(url) { try { return ruleFor(new URL(url).hostname); } catch { return null; } }
