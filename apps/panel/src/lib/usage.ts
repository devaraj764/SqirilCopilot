export const fmtTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n))
export const fmtCost = (c: number, partial = false) => (c <= 0 ? (partial ? "n/a" : "$0.00") : `${partial ? "≥" : "≈"}$${c < 0.01 ? c.toFixed(4) : c.toFixed(2)}`)
