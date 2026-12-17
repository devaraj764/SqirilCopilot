// After typing, did the field take the text? Said in one sentence the agent can act on, so it neither retypes a message that is fine
// (a chat app turned "- " and "1. " into a list and dropped the markers) nor leaves one that is cut off or empty.

const squash = (s) => String(s).replace(/\s+/g, ' ').trim();
// What chat and editor apps rewrite at the start of a line: bullets, numbers and quotes become formatting, and the typed marker goes.
const MARKER = /^[ \t]*(?:[-*•]|\d{1,3}[.)]|>)[ \t]+/;
const withoutMarkers = (text) => String(text).split(/\r\n|\r|\n/).map((l) => l.replace(MARKER, '')).join('\n');

/** '' when the field holds what was typed (whitespace aside), else a short parenthesised note for the tool's answer. */
export function typedNote(typed, now) {
  if (now == null) return ''; // a field that cannot be read back (a password never is)
  const want = squash(typed), have = squash(now);
  if (have === want) return '';
  if (!want) return '';
  if (!have) return ' (the field is empty: nothing was typed into it. Click it and try again)';
  if (have === squash(withoutMarkers(typed))) return ' (the app turned the lines that start with "- " or "1. " into a list and dropped those markers. That is normal: the text is in, send it as it is)';
  let p = 0; while (p < want.length && p < have.length && want[p] === have[p]) p++;
  const cut = have.length < want.length && want.startsWith(have);
  const show = (s) => (p > 0 ? '…' : '') + s.slice(Math.max(0, p - 10), p + 30) + (s.length > p + 30 ? '…' : '');
  return cut
    ? ` (only the first ${have.length} of ${want.length} characters are in the field: it may have a length limit. Send as it is, or shorten the text. Do not clear and retype the same text)`
    : ` (the field differs from what was typed, from character ${p + 1}: typed "${show(want)}" but it has "${show(have)}", ${have.length} characters in all against ${want.length} typed. If the app reformats text that is normal, so send as it is; retype only if something is missing)`;
}
