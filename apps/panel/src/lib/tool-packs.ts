/** Tool packs have no screen: the Copilot only uses their tools. They are installed from the MCP servers page, so the Apps page leaves them out. */
export const TOOL_PACKS = ["file-tools"]

/** Editors planned as apps with a screen. Each has its own public repository and nothing to install yet. */
export const COMING_SOON = [
  { id: "sheets", name: "Sheets", description: "Open and edit spreadsheets, and watch the Copilot's changes as they happen." },
  { id: "docs", name: "Docs", description: "Write and edit Word documents with the Copilot, with every change shown." },
  { id: "slides", name: "Slides", description: "Build and edit presentations, one slide at a time." },
  { id: "pdf", name: "PDF", description: "Read, mark up, join and split PDF files." },
  { id: "notes", name: "Notes", description: "Quick notes and text files the Copilot can read and add to." },
].map((a) => ({ ...a, repo: `https://github.com/devaraj764/sqiril-${a.id}` }))
