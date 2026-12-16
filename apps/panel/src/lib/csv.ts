// A small CSV/TSV reader for the file viewer: quotes ("a, b", "she said ""hi"""), line breaks inside quotes, CRLF, a leading BOM.
// Plain TypeScript with no imports, so the test in test/csv.test.mjs can load it as it is.

/** Guess the separator from the first lines: whichever of , ; tab | gives the most consistent column count. */
export function sniffDelimiter(text: string, name = ""): string {
  if (/\.tsv$/i.test(name)) return "\t"
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter(Boolean).slice(0, 10)
  let best = ",", bestScore = -1
  for (const d of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => parse(l, d)[0]?.length ?? 0)
    const first = counts[0] ?? 0
    if (first < 2) continue
    const score = first * counts.filter((c) => c === first).length
    if (score > bestScore) { best = d; bestScore = score }
  }
  return best
}

/** All rows of the text. A short row stays short; `limit` stops early for big files (rows beyond it are not read). */
export function parse(text: string, delimiter = ",", limit = Infinity): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = "", quoted = false, i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i += 2; continue } quoted = false; i++; continue }
      cell += c; i++; continue
    }
    if (c === '"' && cell === "") { quoted = true; i++; continue }
    if (c === delimiter) { row.push(cell); cell = ""; i++; continue }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++
      i++
      row.push(cell); cell = ""
      if (row.length > 1 || row[0] !== "") rows.push(row) // a blank line is not a row
      row = []
      if (rows.length >= limit) return rows
      continue
    }
    cell += c; i++
  }
  if (cell !== "" || row.length) { row.push(cell); if (row.length > 1 || row[0] !== "") rows.push(row) }
  return rows
}

/** A cell that reads as a plain number (1,234.50 and -3 and 12% count; dates and ids with letters do not). */
export const isNumber = (s: string) => /^[-+]?[$€£₹]?\s?\d[\d,]*(\.\d+)?%?$/.test(s.trim()) || /^[-+]?\d*\.\d+(e[-+]?\d+)?$/i.test(s.trim())
export const toNumber = (s: string) => Number(s.replace(/[^\d.eE+-]/g, ""))
