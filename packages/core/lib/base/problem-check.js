// Problem reports, the part with no Electron: cleaning error text so it can be shown and shared, keeping a short list, and building
// the GitHub issue link. Nothing is sent from here: the user opens the link, reads the issue and submits it themselves.

const MAX = 20;

/**
 * Error text with personal details taken out: the home folder becomes ~, e-mail addresses <email>, web addresses keep only the
 * site (no path or query), long tokens <token>. `home` is the user's home folder.
 */
export function scrub(text, home = '') {
  let s = String(text ?? '');
  if (home && home.length > 1) s = s.split(home).join('~').split(home.replace(/\\/g, '/')).join('~');
  s = s.replace(/(?:\/home|\/Users|[A-Z]:\\Users)[\\/][^\\/\s:'"]+/gi, '~');
  s = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>');
  s = s.replace(/\bfile:\/\/[^\s'")]*?([^\s'")/\\]+\.(?:m?js|cjs|ts|tsx|html)(?::\d+){0,2})(?=[\s'")]|$)/gi, 'file://…/$1'); // keep a script's file name and line
  s = s.replace(/\b(https?|wss?|file):\/\/([^\s/'"?#)]*)(?!…)[^\s'")]*/gi, (m, p, host) => (/^file:\/\/…\//.test(m) ? m : p.toLowerCase() === 'file' ? 'file://…' : `${p}://${host}/…`));
  s = s.replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '<token>');
  s = s.replace(/\b[a-f0-9]{24,}\b/gi, '<token>');
  return s;
}

/** One problem: { kind, message, stack (at most 8 lines), at, count }. */
export function entry(kind, message, stack, home, at = Date.now()) {
  const msg = scrub(message, home).replace(/\s+/g, ' ').trim().slice(0, 300) || 'Unknown error';
  const st = scrub(stack, home).split('\n').map((l) => l.trimEnd()).filter((l, i) => l.trim() && l.trim() !== msg && !(i === 0 && l.includes(msg))).slice(0, 8).join('\n').slice(0, 1500);
  return { kind: String(kind).slice(0, 40), message: msg, stack: st, at, count: 1 };
}

/** The list with `e` added: the same problem again counts up instead of repeating; newest first; at most 20. */
export function add(list, e) {
  const same = list.find((x) => x.kind === e.kind && x.message === e.message);
  const rest = list.filter((x) => x !== same);
  return [same ? { ...same, at: e.at, count: (same.count || 1) + 1, stack: e.stack || same.stack } : e, ...rest].slice(0, MAX);
}

/** The text of a report: what happened, the version and system, then each problem. */
export function reportBody({ version, os, problems, note }) {
  const lines = ['**What happened**', '', note?.trim() || '<!-- What were you doing when it went wrong? -->', '', `**Sqiril Browser** ${version} on ${os}`, ''];
  if (problems.length) lines.push('**Recorded problems** (newest first, personal details removed)', '');
  for (const p of problems) {
    lines.push(`- ${p.kind}: ${p.message}${p.count > 1 ? ` (${p.count} times)` : ''}, ${new Date(p.at).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
    if (p.stack) lines.push('  ```', ...p.stack.split('\n').map((l) => '  ' + l), '  ```');
  }
  return lines.join('\n');
}

/**
 * The GitHub "new issue" link with the report filled in. Browsers and GitHub cut very long links, so problems are dropped from the
 * end, then stacks, until it fits.
 */
export function issueUrl(repo, info, max = 7000) {
  const title = info.problems[0] ? `Problem: ${info.problems[0].message.slice(0, 80)}` : 'Problem report';
  const link = (problems) => `https://github.com/${repo}/issues/new?labels=bug&title=${encodeURIComponent(title)}&body=${encodeURIComponent(reportBody({ ...info, problems }))}`;
  let ps = info.problems;
  let url = link(ps);
  while (url.length > max && ps.some((p) => p.stack)) { const i = ps.findLastIndex((p) => p.stack); ps = ps.map((p, j) => (j === i ? { ...p, stack: '' } : p)); url = link(ps); }
  while (url.length > max && ps.length) { ps = ps.slice(0, -1); url = link(ps); }
  return url;
}

/** Process exits worth recording: not a normal close and not one Sqiril or the user asked for. */
export const isCrash = (reason) => !['clean-exit', 'killed'].includes(String(reason));
