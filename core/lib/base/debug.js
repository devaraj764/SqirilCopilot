// Timing and flow chatter for people working on Sqiril itself: silent unless SQIRIL_DEBUG is set.
export const dbg = process.env.SQIRIL_DEBUG ? (...a) => console.log(...a) : () => {};
