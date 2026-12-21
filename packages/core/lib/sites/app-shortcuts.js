// A shortcut to an app's window: an icon on the desktop and in the applications menu that starts Sqiril Copilot if it is not running and goes
// straight to that app. The desktop program is started as  <program> --app <id>; a second start hands the id over to the one that is running
// (see apps/desktop/src-tauri/src/main.rs). The core learns where that program is from SQIRIL_DESKTOP_EXE, which the desktop app sets, so there
// are no shortcuts when Sqiril runs without it.
//
//   Linux    a .desktop file in the applications menu, and on the desktop when there is one
//   macOS    a small .app in ~/Applications and on the desktop that runs the program with the id
//   Windows  .lnk files in the Start menu and on the desktop, made with PowerShell (the system's own tool for it)
//
// What each system gets is built by plain functions (linuxEntry, macBundle, windowsScript) so it can be checked without that system.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as apps from './apps.js';
import { app } from '../base/app-shim.js';

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const plain = (s) => String(s ?? '').replace(/[\r\n\0]+/g, ' ').trim();
/** A file name for a shortcut: the app's name and "(Sqiril)", with nothing a file system dislikes. */
export const shortcutName = (name) => `${plain(name).replace(/[\\/:*?"<>|]/g, '').replace(/^\.+/, '').slice(0, 60) || 'App'} (Sqiril)`;
const xml = (s) => plain(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`; // one word for sh
const desktopArg = (s) => `"${String(s).replace(/(["`$\\])/g, '\\$1').replace(/%/g, '%%')}"`; // one quoted word of a .desktop Exec line

/** The text of a Linux .desktop file. `icon` is a full path to an image, or an icon name. */
export function linuxEntry({ id, name, exe, icon }) {
  return ['[Desktop Entry]', 'Type=Application', 'Version=1.0', `Name=${plain(name)}`, `Comment=${plain(name)} in Sqiril Copilot`, `Exec=${desktopArg(exe)} --app ${id}`,
    `Icon=${plain(icon) || 'sqiril-copilot'}`, 'Terminal=false', 'Categories=Office;Utility;', 'StartupNotify=true', ''].join('\n');
}

/** The files of a macOS .app that runs the program with the id: { 'Contents/Info.plist', 'Contents/MacOS/launch' } as text. */
export function macBundle({ id, name, exe }) {
  return {
    'Contents/Info.plist': `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n`
      + `<key>CFBundleName</key><string>${xml(name)}</string>\n<key>CFBundleDisplayName</key><string>${xml(name)}</string>\n<key>CFBundleIdentifier</key><string>app.sqiril.shortcut.${id}</string>\n`
      + `<key>CFBundleExecutable</key><string>launch</string>\n<key>CFBundlePackageType</key><string>APPL</string>\n<key>CFBundleVersion</key><string>1</string>\n<key>LSUIElement</key><true/>\n</dict></plist>\n`,
    'Contents/MacOS/launch': `#!/bin/sh\nexec ${sh(exe)} --app ${id}\n`,
  };
}

/** The PowerShell that makes the shortcuts. It reads everything from environment variables (SQ_EXE, SQ_ARGS, SQ_NAME, SQ_ICON, SQ_DESC), so no name or path is ever part of the script. Prints each .lnk it made. */
export const windowsScript = () => [
  '$ErrorActionPreference = "Stop"',
  '$ws = New-Object -ComObject WScript.Shell',
  'foreach ($dir in @([Environment]::GetFolderPath("Programs"), [Environment]::GetFolderPath("Desktop"))) {',
  '  if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }',
  '  $link = Join-Path $dir ($env:SQ_NAME + ".lnk")',
  '  $s = $ws.CreateShortcut($link)',
  '  $s.TargetPath = $env:SQ_EXE; $s.Arguments = $env:SQ_ARGS; $s.WorkingDirectory = Split-Path -Parent $env:SQ_EXE',
  '  $s.IconLocation = $env:SQ_ICON; $s.Description = $env:SQ_DESC; $s.Save()',
  '  Write-Output $link',
  '}',
].join('\n');
/** The PowerShell that finds where the shortcuts would be (it only prints the .lnk paths that exist) and, with SQ_DELETE=1, deletes them. */
export const windowsFindScript = () => [
  'foreach ($dir in @([Environment]::GetFolderPath("Programs"), [Environment]::GetFolderPath("Desktop"))) {',
  '  if (-not $dir) { continue }',
  '  $link = Join-Path $dir ($env:SQ_NAME + ".lnk")',
  '  if (Test-Path -LiteralPath $link) { if ($env:SQ_DELETE -eq "1") { Remove-Item -LiteralPath $link -Force }; Write-Output $link }',
  '}',
].join('\n');

const exeOf = () => { const e = process.env.SQIRIL_DESKTOP_EXE; return e && path.isAbsolute(e) && fs.existsSync(e) ? e : ''; };
const powershell = (script, env) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 20000, windowsHide: true }).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** Where the shortcuts of an app are (or would be) on this system, as files or folders: the applications menu first, then the desktop. Windows is asked from PowerShell. */
function places(id, name, { platform, home }) {
  const file = shortcutName(name);
  if (platform === 'linux') {
    const data = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
    const list = [path.join(data, 'applications', `sqiril-app-${id}.desktop`)];
    const desk = desktopFolder(home); if (desk) list.push(path.join(desk, `sqiril-app-${id}.desktop`));
    return list;
  }
  if (platform === 'darwin') return [path.join(home, 'Applications', `${file}.app`), ...(fs.existsSync(path.join(home, 'Desktop')) ? [path.join(home, 'Desktop', `${file}.app`)] : [])];
  return [];
}
function desktopFolder(home) {
  let d = ''; try { d = execFileSync('xdg-user-dir', ['DESKTOP'], { encoding: 'utf8', timeout: 3000 }).trim(); } catch { /* no xdg-user-dir */ }
  for (const c of [d, path.join(home, 'Desktop')]) { try { if (c && c !== home && fs.statSync(c).isDirectory()) return c; } catch { /* not there */ } }
  return '';
}

/** The app's icon as a file the system can show: written once into Sqiril's folder, or '' when the app has none. */
function iconFile(id, icon) {
  const m = /^data:image\/(svg\+xml|png);base64,(.+)$/.exec(String(icon || ''));
  if (!m) return '';
  const dir = path.join(app.getPath('userData'), 'shortcut-icons'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${id}.${m[1] === 'png' ? 'png' : 'svg'}`);
  fs.writeFileSync(f, Buffer.from(m[2], 'base64')); return f;
}

const nameOf = (id) => { const a = apps.list().find((x) => x.id === id); if (!a || !a.installed) throw new Error('That app is not installed.'); return a; };

/** What the Apps page needs: whether shortcuts can be made here, and where the app's already are. */
export function state(id, o = {}) {
  const platform = o.platform ?? process.platform, home = o.home ?? os.homedir(), exe = o.exe ?? exeOf();
  if (!ID.test(String(id))) throw new Error('That is not an app.');
  const a = nameOf(id);
  const supported = platform === 'linux' || platform === 'darwin' || platform === 'win32';
  if (!a.screen) return { available: false, why: `${a.name} has no screen to open, so it has no shortcut: the Copilot uses it.`, made: [] };
  if (!supported) return { available: false, why: 'Shortcuts are not available on this system.', made: [] };
  if (!exe) return { available: false, why: 'Shortcuts need the Sqiril Copilot desktop app: open this page there.', made: [] };
  let made = [];
  if (platform === 'win32') { try { made = (o.run ?? powershell)(windowsFindScript(), { SQ_NAME: shortcutName(a.name) }); } catch { made = []; } }
  else made = places(id, a.name, { platform, home }).filter((p) => fs.existsSync(p));
  return { available: true, made };
}

/** Make the shortcuts: returns { made: [where] }. A shortcut that already exists is replaced (so a renamed app or a moved program is fixed by making it again). */
export function create(id, o = {}) {
  const platform = o.platform ?? process.platform, home = o.home ?? os.homedir(), exe = o.exe ?? exeOf();
  const st = state(id, { ...o, platform, home, exe });
  if (!st.available) throw new Error(st.why);
  const a = nameOf(id), file = shortcutName(a.name), icon = iconFile(id, a.icon);
  const made = [];
  if (platform === 'linux') {
    const text = linuxEntry({ id, name: a.name, exe, icon });
    for (const p of places(id, a.name, { platform, home })) {
      fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text, { mode: 0o755 }); fs.chmodSync(p, 0o755);
      try { (o.trust ?? ((f) => execFileSync('gio', ['set', f, 'metadata::trusted', 'true'], { timeout: 3000, stdio: 'ignore' })))(p); } catch { /* GNOME asks once: "Allow Launching" */ }
      made.push(p);
    }
  } else if (platform === 'darwin') {
    const files = macBundle({ id, name: a.name, exe });
    for (const p of places(id, a.name, { platform, home })) {
      fs.rmSync(p, { recursive: true, force: true });
      for (const [rel, text] of Object.entries(files)) { const f = path.join(p, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode: rel.endsWith('launch') ? 0o755 : 0o644 }); }
      made.push(p);
    }
  } else {
    made.push(...(o.run ?? powershell)(windowsScript(), { SQ_EXE: exe, SQ_ARGS: `--app ${id}`, SQ_NAME: file, SQ_ICON: `${exe},0`, SQ_DESC: `${plain(a.name)} in Sqiril Copilot` }));
  }
  return { made };
}

/** Take the shortcuts of an app away (nothing else is touched). Used when the person asks, and when the app is removed. */
export function remove(id, o = {}) {
  const platform = o.platform ?? process.platform, home = o.home ?? os.homedir();
  if (!ID.test(String(id))) return { removed: [] };
  const a = apps.list().find((x) => x.id === id);
  const name = a?.name ?? id;
  let removed = [];
  if (platform === 'win32') { try { removed = (o.run ?? powershell)(windowsFindScript(), { SQ_NAME: shortcutName(name), SQ_DELETE: '1' }); } catch { removed = []; } }
  else for (const p of places(id, name, { platform, home })) { if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); removed.push(p); } }
  try { fs.rmSync(path.join(app.getPath('userData'), 'shortcut-icons', `${id}.svg`), { force: true }); fs.rmSync(path.join(app.getPath('userData'), 'shortcut-icons', `${id}.png`), { force: true }); } catch { /* none */ }
  return { removed };
}
