// Turns a row of the activity log into words a person reads: "Clicked "Send" on mail.google.com".
export type ActivityRow = { tool: string; what: string; url?: string; ok: boolean; error?: string; at: number }

const VERB: Record<string, string> = {
  navigate: "Opened", new_tab: "Opened a new tab", close_tab: "Closed a tab", click: "Clicked", type: "Typed", select_option: "Chose an option",
  fill_form: "Filled a form", run_command: "Ran a command", save_page: "Saved a page", save_data: "Saved data", save_document: "Saved a document",
  remember: "Remembered", schedule_task: "Scheduled", watch_page: "Started watching", upload_file: "Uploaded a file",
}
export const hostOf = (u?: string) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : "" } catch { return "" } }

export function describeActivity(r: ActivityRow): { title: string; where: string } {
  const verb = VERB[r.tool] ?? r.tool.replace(/_/g, " ")
  const what = (r.what || "").trim()
  const where = hostOf(r.url)
  if (what === "(private tab)") return { title: `${verb} in a private tab`, where: "" }
  // "element 6" is an id that changes on every page read: say it plainly rather than show it.
  const bare = /^element \d+$/.test(what)
  const detail = bare || !what ? "" : what.replace(/^https?:\/\//, "").replace(/\/$/, "")
  const title = r.tool === "navigate" || r.tool === "new_tab" ? (detail ? `${verb} ${detail}` : verb)
    : r.tool === "click" && bare ? "Clicked a button or link"
    : detail ? `${verb} ${detail}` : verb
  return { title, where: r.tool === "navigate" || r.tool === "new_tab" ? "" : where }
}
