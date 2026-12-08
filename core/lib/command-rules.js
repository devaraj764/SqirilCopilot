// Which terminal commands may be remembered, and which always ask. Plain logic (no Electron), same on every OS.
// Programs where the second word is the real action, so "git status" can be allowed without "git push".
const SUBCOMMAND = new Set(['git', 'npm', 'npx', 'pnpm', 'yarn', 'docker', 'cargo', 'go', 'kubectl', 'pip', 'pip3', 'brew', 'apt', 'apt-get', 'systemctl', 'gh']);
// Programs that can run anything (or overwrite/delete files), so "always allow" is never offered for them.
const NEVER_REMEMBER = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'python', 'python3', 'node', 'deno', 'bun', 'perl', 'ruby', 'php', 'sudo', 'su', 'doas', 'env', 'xargs', 'eval', 'exec', 'ssh', 'scp', 'rsync', 'nc', 'ncat', 'curl', 'wget', 'find', 'awk', 'rm', 'rmdir', 'dd', 'mkfs', 'chmod', 'chown', 'mv', 'cp', 'kill', 'pkill', 'killall', 'shutdown', 'reboot', 'cmd', 'powershell', 'pwsh',
  'sed', 'tee', 'tar', 'unzip', 'ln', 'truncate', 'shred', 'crontab', 'at', 'tmux', 'screen', 'nohup', 'script', 'git-shell',
  // Windows: delete/move/overwrite files, edit the registry, run code, change services or accounts
  'del', 'erase', 'move', 'copy', 'xcopy', 'robocopy', 'ren', 'rename', 'attrib', 'icacls', 'takeown', 'cipher', 'reg', 'regedit', 'regsvr32', 'rundll32', 'mshta', 'wscript', 'cscript',
  'certutil', 'bitsadmin', 'msiexec', 'wmic', 'taskkill', 'schtasks', 'sc', 'net', 'net1', 'netsh', 'diskpart', 'bcdedit', 'start', 'call', 'powershell_ise', 'wsl', 'bash.exe',
  // macOS: can run scripts, read the keychain, or change the system
  'osascript', 'open', 'launchctl', 'diskutil', 'hdiutil', 'defaults', 'security', 'dscl', 'sysadminctl', 'pmset', 'networksetup', 'spctl', 'csrutil', 'tccutil', 'automator']);
// Shell syntax that chains or redirects, so a command containing it is never matched against a remembered rule.
const CHAINING = /[;&|<>`\n\r(){}$%^]/; // also $VAR, %VAR% and ^ (cmd.exe escape): the real command depends on the environment
// Always asks, even when everything is allowed.
const RISKY = [
  /\brm\s+(-\w*\s+)*-\w*[rf]/i, /\bsudo\b/i, /\bsu\s+-?\w*\s*$/i, /\bmkfs/i, /\bdd\s+.*\bof=/i, /\b(shutdown|reboot|halt|poweroff)\b/i,
  /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/i, /\bchmod\s+(-\w+\s+)*[0-7]*7[0-7]*\s+\//i, />\s*\/dev\/(sd|nvme|disk)/i,
  /\bgit\s+push\b.*(--force|-f\b)/i, /\bgit\s+reset\s+--hard/i, /:\(\)\s*\{/, /\b(del|rd|rmdir)\s+\/[sq]/i, /\bformat\s+[a-z]:/i, /\.ssh\b|\.aws\b|\.gnupg\b|\/etc\/(passwd|shadow)/i,
  // credentials and key stores on any system
  /\.kube\b|\.netrc|\.npmrc|\.docker[\\/]config|id_(rsa|ed25519|ecdsa)|Library[\\/]Keychains|Microsoft[\\/]Credentials|\b(ntds\.dit|sam)\b.*\b(save|copy)\b/i,
  // Windows / PowerShell
  /\bremove-item\b[^\n]*-recurse/i, /\b(iex|invoke-expression)\b/i, /\b(iwr|irm|invoke-webrequest|invoke-restmethod)\b[^|\n]*\|\s*(iex|invoke-expression)/i,
  /\bset-executionpolicy\b/i, /\bformat-volume\b|\bclear-disk\b|\bdiskpart\b|\bbcdedit\b/i, /\b(stop|restart)-computer\b/i,
  /\breg(\.exe)?\s+(add|delete|import)\b/i, /\bschtasks\b[^\n]*\/create/i, /\bnet1?\s+(user|localgroup)\b/i, /\bcipher\s+\/w/i, /\bHK(LM|CU|EY_)/i, /\b(rd|rmdir)\s+\/s/i, /\btakeown\b|\bicacls\b[^\n]*\/grant/i,
  // macOS
  /\bosascript\b/i, /\bdiskutil\s+(erase|partition|secure|apfs\s+delete)/i, /\bcsrutil\b|\btccutil\b|\bspctl\b[^\n]*--master-disable/i, /\bsecurity\s+(find|dump|export|delete|add)-/i, /\blaunchctl\s+(load|bootstrap|submit|enable)\b/i, /\bdscl\b|\bsysadminctl\b/i,
  // persistence / scheduling on Linux
  /\bcrontab\s+(-\w+\s+)*(-r|-e|[^-\s])/i, /\bsystemctl\s+(enable|mask|disable)\b/i,
];

/** "git status -s" -> "git status", "ls -la /tmp" -> "ls". Empty when the command is too complex to remember safely. */
export function commandKey(command) {
  const c = String(command || '').trim();
  if (!c || CHAINING.test(c)) return '';
  const t = c.split(/\s+/);
  let prog = t[0].split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|com|ps1|vbs|msc)$/, '');
  if (/^[a-z]+-[a-z]+$/.test(prog) && !SUBCOMMAND.has(prog) && !prog.startsWith('get-')) return ''; // PowerShell cmdlets (Remove-Item, Invoke-Expression...) are never remembered
  if (!/^[\w.+-]+$/.test(prog) || NEVER_REMEMBER.has(prog)) return '';
  if (SUBCOMMAND.has(prog)) return t[1] && /^[\w-]+$/.test(t[1]) ? `${prog} ${t[1]}` : '';
  return prog;
}
export const isRisky = (command) => RISKY.some((r) => r.test(command));
