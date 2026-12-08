// Comparing two screenshots for "Expect ... to look like "name"". Plain module, no Electron: it works on raw 4-byte-per-pixel
// bitmaps (BGRA from Electron's nativeImage, but the order does not matter here), so tests can load it.

/**
 * Pixels whose colour differs by more than `threshold` (0-255, in any channel) between a and b, both width x height.
 * Returns { changed, ratio, diff }: diff is a bitmap of b, faded, with the changed pixels in red, for the report.
 */
export function compareBitmaps(a, b, width, height, threshold = 40) {
  const n = width * height, diff = Buffer.alloc(n * 4);
  let changed = 0;
  for (let i = 0; i < n * 4; i += 4) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
    if (d > threshold) { changed++; diff[i] = 0; diff[i + 1] = 0; diff[i + 2] = 255; diff[i + 3] = 255; } // red in BGRA
    else { const g = 200 + Math.round((b[i] + b[i + 1] + b[i + 2]) / 3 / 255 * 55); diff[i] = diff[i + 1] = diff[i + 2] = g; diff[i + 3] = 255; }
  }
  return { changed, ratio: n ? changed / n : 0, diff };
}

/** "2%" or "0.5 %" -> 0.02 / 0.005; the default allowance is 0.1% of the pixels (anti-aliasing, a blinking caret). */
export const DEFAULT_TOLERANCE = 0.001;
export function parseTolerance(s) {
  const m = /^(\d+(?:\.\d+)?)\s*%$/.exec(String(s || '').trim());
  if (!m) return null;
  const v = +m[1] / 100;
  return v >= 0 && v <= 0.5 ? v : null;
}

/** A screenshot name that is safe as a file name: letters, digits, - and _. */
export const shotName = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
