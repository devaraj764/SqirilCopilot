// An app's icon, checked: a small .png or a plain .svg picture. The panel shows it as an <img> from a data address, so an SVG cannot run a
// script there, but one that carries a script, a link or an embedded image is refused anyway.
export const ICON_MAX = 64 * 1024;

/** A data address for the icon bytes, or throws a plain sentence. `ext` is "svg" or "png". */
export function iconData(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new Error('The icon is empty.');
  if (buf.length > ICON_MAX) throw new Error(`The icon must be under ${ICON_MAX / 1024} KB.`);
  if (ext === 'png') {
    if (buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('The icon is not a real PNG file.');
    return `data:image/png;base64,${buf.toString('base64')}`;
  }
  if (ext !== 'svg') throw new Error('The icon must be a .svg or .png file.');
  const t = buf.toString('utf8');
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(t) || /<script|\son\w+\s*=|javascript:|<foreignObject|<image|<use\b|href\s*=\s*["'](?!#)/i.test(t)) throw new Error('The icon is not a plain SVG picture (no scripts, links or embedded images).');
  return `data:image/svg+xml;base64,${buf.toString('base64')}`;
}

/** Back from a data address made above (what the apps list carries): the same checks again, so a list cannot smuggle in anything else. */
export function iconFromDataUrl(u) {
  const m = /^data:image\/(svg\+xml|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(u ?? ''));
  if (!m) throw new Error('The icon is not in a form that can be shown.');
  return iconData(Buffer.from(m[2], 'base64'), m[1] === 'png' ? 'png' : 'svg');
}
