// Turns a key spec such as "Ctrl+Shift+Home" into what Electron's sendInputEvent expects. Plain module, no Electron.

const NAMES = { enter: 'Enter', return: 'Enter', tab: 'Tab', esc: 'Escape', escape: 'Escape', backspace: 'Backspace', delete: 'Delete', del: 'Delete', space: 'Space',
  up: 'Up', arrowup: 'Up', down: 'Down', arrowdown: 'Down', left: 'Left', arrowleft: 'Left', right: 'Right', arrowright: 'Right',
  home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert' };
const MODS = { ctrl: 'control', control: 'control', cmd: 'meta', command: 'meta', meta: 'meta', shift: 'shift', alt: 'alt', option: 'alt' };

/** "Ctrl+Shift+Home" -> { keyCode: 'Home', modifiers: ['control','shift'] }. Throws on a name it does not know. */
export function parseKey(spec) {
  const parts = String(spec || '').split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) throw new Error('No key given.');
  const key = parts.pop();
  const modifiers = parts.map((m) => { const x = MODS[m.toLowerCase()]; if (!x) throw new Error(`Unknown modifier "${m}". Use Ctrl, Shift, Alt or Cmd.`); return x; });
  const k = NAMES[key.toLowerCase()] || (/^f([1-9]|1[0-2])$/i.test(key) ? key.toUpperCase() : key.length === 1 ? key : null);
  if (!k) throw new Error(`Unknown key "${key}". Use Enter, Tab, Escape, Backspace, Delete, Space, Up, Down, Left, Right, Home, End, PageUp, PageDown, F1-F12 or a single character.`);
  return { keyCode: k, modifiers };
}
