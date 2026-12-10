import { ControlBar } from "@/components/chat/control-bar"
import { LayoutDashboard, ArrowDown, ArrowUp, Paperclip, Brain, Check, ChevronRight, History, Map as MapIcon, MessageSquare, Package, Plus, Sparkles, Square, Trash2, Workflow, X, Zap, ChevronDown } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { Logo } from "@/components/logo"
import { fmtCost, fmtTokens } from "@/lib/usage"
import type { AgentEvent, NavInfo, Provider } from "@/env"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { core } from "@/lib/core"
import { Tip } from "@/components/ui/tooltip"
import { Ctx } from "@/components/ui/context-menu"
import type { Msg } from "./chat/types"
import { parseApproval, wrap } from "./chat/types"
import { group, Work } from "./chat/work"
import { Reply } from "./chat/reply"
import { AGENT_LIST, PROVIDERS, ModelPick, SubModelPick } from "./chat/pickers"



const INTRO: Msg = {
  kind: "assistant",
  text: "Tell me what you want done in the browser, e.g. “find the top 3 Hacker News stories and summarize them”.",
}

const CMD_ICON: Record<string, typeof Sparkles> = { summarize: Sparkles, "explain-sitemap": MapIcon, compact: Sparkles, solo: Zap, save: Brain, brain: Brain, history: History, settings: Workflow, new: Plus, clear: Trash2, help: MessageSquare }


const PANEL_PAGES: { id: "settings" | "ai" | "memory" | "reminders" | "brain" | "connectors" | "packs" | "files" | "usage" | "mcp" | "updates" | "setup" | "health" | "webtest" | "overview"; name: string }[] = [
  { id: "settings", name: "Settings" }, { id: "ai", name: "Models & agents" }, { id: "brain", name: "Brain" }, { id: "memory", name: "Memory" }, { id: "reminders", name: "Reminders & watchers" }, { id: "connectors", name: "Connectors" }, { id: "packs", name: "Site packs" },
  { id: "files", name: "My files" }, { id: "usage", name: "Usage" }, { id: "health", name: "Health & activity" },
  { id: "mcp", name: "Connect MCP" }, { id: "updates", name: "Updates & data" }, { id: "setup", name: "Get started" }, { id: "webtest", name: "Web testing" }, { id: "overview", name: "Overview" },
]
const BUILTIN = new Set(["remind","remember","research", "work", "teach", "learn", "find-flow", "flows", "general", "record", "compact", "summarize", "solo", "explain-sitemap", "save", "new", "clear", "history", "brain", "help", "model", "settings", "agent", "status"]) // a flow command may not take these names
export function ChatPanel({ provider, models, onClose, pack, url }: { models?: Partial<Record<Provider, string>>; provider?: Provider; onClose?: () => void; pack?: NavInfo["pack"]; url?: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([INTRO])
  // Sqiril Copilot runs on a coding agent already installed on this computer. If there is none, say so up front.
  const [noAgent, setNoAgent] = useState(false)
  const [found, setFound] = useState<Partial<Record<Provider, string | null>>>({})
  useEffect(() => {
    const check = () => window.sqiril.detectAgents().then((f) => { setFound(f); setNoAgent(Object.values(f).every((v) => !v)) }).catch(() => {})
    check()
    window.addEventListener("focus", check)
    return () => window.removeEventListener("focus", check)
  }, [])
  const [goal, setGoal] = useState("")
  const [agent, setAgentState] = useState<string>(() => { const a0 = localStorage.getItem("sqiril.agent"), a = a0 === "learn" ? "teach" : a0; return AGENT_LIST.some((x) => x.id === a) ? a! : "general" })
  const setAgent = (id: string) => { setAgentState(id); localStorage.setItem("sqiril.agent", id) }
  const agentName = AGENT_LIST.find((x) => x.id === agent)?.name ?? "General"
  const [rec, setRec] = useState<{ task?: string } | null>(null) // the agent asked the user to show it something
  useEffect(() => window.sqiril.onRecording((s) => setRec(s.on ? { task: s.task } : null)), [])
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const lastGoal = useRef("")
  const nearEnd = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const [chatId, setChatId] = useState<string>(() => crypto.randomUUID())
  const [showHistory, setShowHistory] = useState(false)
  const [histQ, setHistQ] = useState("")
  useEffect(() => { if (!showHistory) return; const t = setTimeout(() => window.sqiril.chatsSearch(histQ).then(setPast).catch(() => {}), 150); return () => clearTimeout(t) }, [histQ, showHistory])
  const [past, setPast] = useState<{ id: string; title: string; updated: number }[]>([])

  // Save the chat as it grows (once it has a question in it).
  useEffect(() => {
    const first = msgs.find((m) => m.kind === "user")
    if (!first) return
    const t = setTimeout(() => { window.sqiril.chatsSave({ id: chatId, title: first.text.replace(/\s+/g, " ").trim(), messages: msgs }) }, 400)
    return () => clearTimeout(t)
  }, [msgs, chatId])

  const newChat = () => { if (running) return; setRateable(false); setUsage({ tokens: 0, sent: 0, out: 0, cost: 0, unpriced: false }); setMsgs([INTRO]); setChatId(crypto.randomUUID()); setShowHistory(false) }
  const openHistory = async () => {
    if (!showHistory) {
      try { setPast(await window.sqiril.chatsList()) }
      catch { setMsgs((m) => [...m, { kind: "error", text: "Couldn't load history. Restart Sqiril Copilot (sqiril-copilot) and reload the extension, then try again." }]); return }
    }
    setShowHistory(!showHistory)
  }
  const openChat = async (id: string) => {
    const m = await window.sqiril.chatsGet(id)
    if (m) { setRateable(false); setMsgs((m as Msg[]).map((x) => { const a = x.kind === "approval" ? parseApproval(x.text) : null; return a && !a.decision ? { ...x, text: JSON.stringify({ ...a, decision: "expired" }) } : x }));  setChatId(id); setShowHistory(false) }
  }
  const [usage, setUsage] = useState({ tokens: 0, sent: 0, out: 0, cost: 0, unpriced: false })
  const [rateable, setRateable] = useState(false) // the last answer used saved flows, so it can be marked as not right
  const runningRef = useRef(false)
  runningRef.current = running
  const msgsRef = useRef(msgs)
  msgsRef.current = msgs
  useEffect(() => window.sqiril.onChatOpen((id) => { if (!runningRef.current) openChat(id) }), []) // "Continue" on the new-tab page
  useEffect(() => { // open the last chat by default, unless something was already started
    let live = true
    window.sqiril.chatsList().then((l) => { if (live && l[0] && !runningRef.current && msgsRef.current.length <= 1) openChat(l[0].id) }).catch(() => {})
    return () => { live = false }
  }, [])
  const removeChat = async (id: string) => {
    await window.sqiril.chatsDelete(id)
    setPast((p) => p.filter((c) => c.id !== id))
    if (id === chatId) { setMsgs([INTRO]); setChatId(crypto.randomUUID()) }
  }

  useEffect(() => {
    const off = window.sqiril.onAgent((e: AgentEvent) => {
      if (e.kind === "paused") { setPaused(e.text === "1"); return }
      if (e.kind === "done") { setRunning(false); setPaused(false); return }
      if (e.kind === "rateable") { setRateable(true); return }
      if (e.kind === "usage") {
        try { const u = JSON.parse(e.text); setUsage((t) => ({ tokens: t.tokens + u.input + u.output + u.cacheRead + u.cacheWrite, sent: t.sent + u.input + u.cacheRead + u.cacheWrite, out: t.out + u.output, cost: t.cost + (u.cost ?? 0), unpriced: t.unpriced || u.cost == null })) } catch { /* ignore */ }
        return
      }
      if (e.kind === "approval-done") {
        const d = parseApproval(e.text)
        if (d) setMsgs((m) => m.map((x) => { const a = x.kind === "approval" ? parseApproval(x.text) : null; return a && a.id === d.id && !a.decision ? { ...x, text: JSON.stringify({ ...a, decision: (d as unknown as { decision: string }).decision }) } : x }))
        return
      }
      const kind = e.kind === "final" ? "assistant" : e.kind
      setMsgs((m) => [...m, { kind, text: e.text }])
    })
    return () => { off() }
  }, [])

  useEffect(() => { const last = msgs[msgs.length - 1]; if (nearEnd.current || last?.kind === "user") end.current?.scrollIntoView({ block: "end", behavior: "smooth" }) }, [msgs])

  const items = useMemo(() => group(msgs), [msgs])
  const lastReply = items.reduce((n, it, i) => (it.type === "msg" && it.kind === "assistant" ? i : n), -1)

  const historyOf = () => msgs.flatMap((m) => (m.kind === "user" || m.kind === "assistant") && m !== INTRO ? [{ role: m.kind, text: m.text }] : [])
  const answerApproval = (id: string, decision: "once" | "always" | "session" | "deny") => {
    window.sqiril.answerApproval(id, decision)
    setMsgs((m) => m.map((x) => { const a = x.kind === "approval" ? parseApproval(x.text) : null; return a && a.id === id && !a.decision ? { ...x, text: JSON.stringify({ ...a, decision }) } : x }))
  }
  const replyQuestion = (id: string, text: string) => {
    window.sqiril.replyQuestion(id, text)
    const secret = !!parseApproval(msgs.find((x) => x.kind === "approval" && parseApproval(x.text)?.id === id)?.text ?? "")?.secret
    const decision = text.trim() ? (secret ? "Answered: (kept private)" : "Answered: " + text.trim().slice(0, 200)) : "skipped"
    setMsgs((m) => m.map((x) => { const a = x.kind === "approval" ? parseApproval(x.text) : null; return a && a.id === id && !a.decision ? { ...x, text: JSON.stringify({ ...a, decision }) } : x }))
  }
  const echo = (text: string) => setMsgs((m) => [...m, { kind: "user", text }]) // a typed command shows up as the user's message
  const say = (text: string, kind: Msg["kind"] = "assistant") => setMsgs((m) => [...m, { kind, text }])
  const [dragging, setDragging] = useState(false)
  const addFiles = (r: { ok: boolean; added: string[]; errors: string[] }) => {
    if (r.added.length) say(`Added to My files: ${r.added.join(", ")}. Open Brain > Documents to give each a note about what it is for, so I pick the right one.`)
    if (r.errors.length) say(r.errors.join(" "), "error")
  }
  const start = (shown: string, task: string, history: { role: "user" | "assistant"; text: string }[], as?: string) => {
    setMsgs((m) => { const l = m[m.length - 1]; return l && l.kind === "user" && l.text === shown ? m : [...m, { kind: "user", text: shown }] }) // a command already echoed its own line
    setGoal(""); setRunning(true)
    setRateable(false)
    window.sqiril.run(task, history, as ?? agent)
  }

  // "Ask Sqiril Copilot about..." from the page's right-click menu.
  const startRef = useRef(start)
  startRef.current = start
  useEffect(() => window.sqiril.onChatAsk((a) => { if (!runningRef.current) startRef.current(a.shown, a.task, []) }), [])

  const commands: { name: string; hint: string; info?: string; run: (arg: string) => void | Promise<void> }[] = [
    ...AGENT_LIST.map((a) => ({ name: a.id, hint: `/${a.id} [task]: switch to the ${a.name} agent (${a.note.toLowerCase()}); with a task, run it now`, info: `Switches this chat to the ${a.name} agent: ${a.note}. Add a task to run it straight away, e.g. /${a.id} ${a.id === "research" ? "best budget laptops 2026" : a.id === "work" ? "open my calendar and list tomorrow" : a.id === "learn" ? "how to export a report on this site" : "find the pricing page"}.`, run: (t: string) => { setAgent(a.id); if (t) start(`/${a.id} ${t}`, t, historyOf(), a.id); else say(`Switched to the ${a.name} agent.`) } })),
    { name: "record", hint: "/record <what to record>: the Teach agent asks you to show it once, then saves it", info: "Switches to the Teach agent. It asks you to do the task once while Sqiril records your clicks, keys and scrolling on the page (passwords are never recorded), checks the recording by replaying it, then saves a short guide. Example: /record change a cell in this sheet.", run: (t) => { if (!t) return say("Usage: /record <what you will show me>, for example /record how I add a row to this sheet"); setAgent("learn"); start(`/record ${t}`, `Learn this by watching the user do it: ${t}. Call ask_user_to_record with that task, then check it by replaying, then save what you learned.`, historyOf(), "learn") } },
    { name: "remind", hint: "/remind <hourly|daily|weekly> <task>: remind me to do something; /remind list, /remind remove <number>", info: "Sets a repeating reminder. When it is due Sqiril notifies you and shows a Run button; one click starts the Copilot on it. It never runs by itself. Example: /remind daily check the price on https://example.com/item. /remind list shows them, /remind remove 2 deletes the second.", run: async (a) => {
      const list = await window.sqiril.scheduleList()
      const t = a.trim()
      if (!t || t === "list") return say(list.length ? list.map((x, i) => `${i + 1}. ${x.every}: ${x.goal}`).join("\n") : "No reminders. Usage: /remind daily <task>")
      const rm = t.match(/^(?:remove|delete|cancel)\s+(\d+)$/i)
      if (rm) { const x = list[Number(rm[1]) - 1]; if (!x) return say("No reminder with that number. Try /remind list", "error"); window.sqiril.scheduleRemove(x.id); return say(`Removed: ${x.goal}`) }
      const m = t.match(/^(hourly|daily|weekly)\s+([\s\S]+)$/i)
      if (!m) return say("Usage: /remind <hourly|daily|weekly> <task>, for example /remind daily check the price on this page", "error")
      const r = await window.sqiril.scheduleAdd(m[2].trim(), m[1].toLowerCase())
      say(r.ok ? `Reminder set (${m[1].toLowerCase()}): ${m[2].trim()}. I will notify you when it is due.` : r.error ?? "Could not set that reminder", r.ok ? "assistant" : "error")
    } },
    { name: "files", hint: "/files [add]: see your saved files (resume...) or add some; the Copilot attaches the right one when a page asks", info: "Your files, such as a resume, are kept in Sqiril's own folder. When a page asks for an upload the Copilot picks the one that fits and asks you first. /files lists them, /files add opens the file picker. You can also drop files on the chat or use the paperclip.", run: async (a) => {
      if (/^add\b/i.test(a.trim())) return void addFiles(await window.sqiril.filesAdd())
      const l = await window.sqiril.filesList()
      say(l.length ? `**Your files** (the Copilot sees the names and notes only)\n\n${l.map((f) => `- ${f.label} (${f.name})${f.note ? `: ${f.note}` : ""}`).join("\n")}\n\n/files add to add more, or manage them in Brain > Documents.` : "You have no files yet. Use /files add, the paperclip, or drop a file here, for example your resume.")
    } },
    { name: "remember", hint: "/remember <fact>: save something about you for future chats", info: "Saves a short fact or preference about you to Sqiril's memory so later chats know it. Example: /remember I prefer metric units. Never save passwords or payment details.", run: (t) => { if (!t) return say("Usage: /remember <something about you>, for example /remember I work at Acme and prefer dark mode"); start(`/remember ${t}`, `Remember this about me using the remember tool, then confirm in one short sentence: ${t}`, []) } },
    { name: "compact", hint: "Shrink this chat into short notes to save tokens", info: "Replaces this long chat with short notes of what matters, so later messages cost fewer tokens. The notes stay in this chat; nothing is deleted from your history.", run: async () => {
      const h = historyOf()
      if (h.length < 2) return say("Nothing to compact yet.")
      setBusyCmd(true)
      const r = await window.sqiril.compactChat(h)
      setBusyCmd(false)
      if (!r.ok) return say(r.error ?? "Could not compact", "error")
      setMsgs([INTRO, { kind: "assistant", text: `**Earlier conversation, compacted** (${h.length} messages)\n\n${r.summary}` }])
    } },
    { name: "summarize", hint: "Summarize the current page (fresh, no chat history)", info: "Reads the page you are on and gives a few short bullets. It starts fresh: your earlier chat messages are not sent along.", run: () => start("/summarize", "Summarize the current page in a few short bullet points.", []) },
    { name: "solo", hint: "/solo <task>: run a task without sending the chat history", info: "Runs one task without sending the earlier chat, which is cheaper and avoids old context confusing the task. Example: /solo find the pricing page.", run: (a) => { if (!a) return say("Usage: /solo <what to do>"); start(a, a, []) } },
    { name: "explain-sitemap", hint: "/explain-sitemap [focus]: explain how the current site is laid out (sections, key pages, what you can do where)", info: "Explains how the current site is laid out. The copilot reads the page, tries /sitemap.xml and robots.txt in a new tab, and looks at the navigation, footer and account areas. It never clicks anything that changes data. You get the main sections, the key pages with links, where the common tasks happen, and anything confusing. It saves nothing itself; Sqiril learns about the site as it works. Add a focus to narrow it, e.g. /explain-sitemap checkout and returns.", run: (a) => {
      const task = `Explain the sitemap of the site open in the current tab, in plain language. Read the page; also try its /sitemap.xml (and robots.txt) in a new tab if they exist, and look at the main navigation, footer links and any account/settings areas. Do not click anything that changes data. ${a ? `Focus on: ${a}. ` : ""}Reply with a short outline: the main sections and what each is for, the most useful pages (with their URLs), where the main tasks happen (search, account, checkout, downloads...), and anything confusing or hidden. Do not save anything yourself.`
      start(a ? `/explain-sitemap ${a}` : "/explain-sitemap", task, historyOf())
    } },
    // Settings you can reach from the chat. These are commands you type: the Copilot (the AI) has no tool for settings.
    { name: "settings", hint: "/settings [page]: open the control panel (settings, ai, brain, memory, reminders, connectors, packs, files, usage, mcp, updates, setup, health)", info: "Opens the control panel on the page you name, or on Settings. Only you can do this: the Copilot itself cannot open or change settings.", run: (a) => {
      const want = a.trim().toLowerCase().replace(/^site ?packs?$/, "packs").replace(/^(web ?testing|tests?)$/, "webtest").replace(/^(my )?files$/, "files").replace(/^(models?|agents?)$/, "ai").replace(/^activity$/, "health")
      const page = PANEL_PAGES.find((p) => p.id === (want || "settings"))
      if (!page) return say(`No page "${a.trim()}". Pages: ${PANEL_PAGES.map((p) => p.id).join(", ")}.`, "error")
      window.sqiril.openApp(page.id)
      say(`Opened **${page.name}** in the control panel.`)
    } },
    { name: "status", hint: "Show the agent, model, mode, Hybrid Brain, connectors and reminders", info: "A quick look at how Sqiril Copilot is set up right now, without leaving the chat.", run: async () => {
      const [sem, cons, rem] = await Promise.all([window.sqiril.brainSemantic().catch(() => null), window.sqiril.connectorsList().catch(() => []), window.sqiril.scheduleList().catch(() => [])])
      const p = PROVIDERS.find((x) => x.id === provider)
      const brain = !sem ? "unknown" : sem.installing || sem.running ? `installing (${sem.pct || 0}%)` : sem.enabled && sem.installed ? `on (${sem.models.find((m) => m.id === sem.model)?.name ?? sem.model}${sem.total ? `, ${sem.done} of ${sem.total} items indexed` : ""})` : "off (keyword search only)"
      const on = cons.filter((c) => c.connected)
      say([
        "**Status**",
        `- Coding agent: **${p?.name ?? "none"}**${provider && found[provider] === null ? " (not installed on this computer)" : ""}`,
        `- Model: ${provider && models?.[provider] ? models[provider] : "Default"}`,
        `- Mode: ${AGENT_LIST.find((x) => x.id === agent)?.name ?? agent}`,
        `- Hybrid Brain: ${brain}`,
        `- Connectors: ${on.length ? on.map((c) => c.name).join(", ") : "none connected"}`,
        `- Reminders and watchers: ${rem.length}`,
        "",
        "Change them with /agent, /model, /general (or another mode), or /settings.",
      ].join("\n"))
    } },
    { name: "agent", hint: "/agent [claude-code|codex|gemini|antigravity|opencode|api]: choose the coding agent that does the thinking", info: "With no name, lists the coding agents and which are installed. With a name, switches to it for the next message. The same as the agent menu under the chat box.", run: async (a) => {
      const t = a.trim().toLowerCase().replace(/\s+/g, "-")
      if (!t) return say(`**Coding agents**\n\n${PROVIDERS.map((x) => `- ${x.id === provider ? "**" + x.name + "** (in use)" : x.name}: \`/agent ${x.id}\`${found[x.id] === null ? " · not installed" : ""}`).join("\n")}`)
      const x = PROVIDERS.find((p) => p.id === t || p.id.startsWith(t) || p.name.toLowerCase().replace(/\s+/g, "-") === t)
      if (!x) return say(`No agent "${a.trim()}". Choose ${PROVIDERS.map((p) => p.id).join(", ")}.`, "error")
      if (running) return say("Wait for the current task to finish, then switch.", "error")
      if (found[x.id] === null) return say(x.id === "api" ? "The Model API is not set up yet. Add its address and model in /settings." : `${x.name} is not installed on this computer. Install it from /settings.`, "error")
      if (x.id === provider) return say(`Already using ${x.name}.`)
      await window.sqiril.setSettings({ provider: x.id })
      say(`Switched to **${x.name}**. It answers your next message.`)
    } },
    { name: "model", hint: "/model [name|default]: choose the model the coding agent uses", info: "With no name, lists the models of the current coding agent. With a name (or part of one), switches to it; /model default goes back to the agent's own setting.", run: async (a) => {
      if (!provider) return say("Choose a coding agent first with /agent.", "error")
      const p = PROVIDERS.find((x) => x.id === provider)!
      if (provider === "antigravity") return say("Antigravity picks its own model; there is nothing to choose here.")
      const list = await window.sqiril.agentModels(provider).catch(() => [] as { id: string; name: string; note: string }[])
      const cur = models?.[provider] ?? ""
      const t = a.trim().toLowerCase()
      if (!t) return say(`**Models for ${p.name}**\n\n- ${!cur ? "**Default** (in use)" : "Default"}: \`/model default\`\n${list.map((m) => `- ${m.id === cur ? `**${m.name}** (in use)` : m.name}: \`/model ${m.id}\``).join("\n")}${list.length ? "" : "\n\nCould not read this agent's model list."}`)
      if (running) return say("Wait for the current task to finish, then switch.", "error")
      const pick = t === "default" ? { id: "", name: "Default" } : list.find((m) => m.id.toLowerCase() === t) ?? list.find((m) => m.name.toLowerCase() === t) ?? list.find((m) => m.id.toLowerCase().includes(t) || m.name.toLowerCase().includes(t))
      if (!pick) return say(`No ${p.name} model matches "${a.trim()}". /model lists them.`, "error")
      if (pick.id === cur) return say(`Already using ${pick.name}.`)
      await window.sqiril.setSettings({ models: { ...models, [provider]: pick.id } })
      say(`${p.name} now uses **${pick.name}**${pick.id ? "" : " (its own setting)"} from your next message.`)
    } },
    { name: "save", hint: "Save the current page to the Brain", info: "Saves the current page to your Brain so you can search it later.", run: async () => { const r = await window.sqiril.kbSavePage(); say(r.ok ? `Saved “${r.title}” to the Brain.` : r.error ?? "Open a web page first", r.ok ? "assistant" : "error") } },
    ...(pack?.commands ?? []).filter((fc) => !BUILTIN.has(fc.command)).map((fc) => ({ name: fc.command, hint: `/${fc.command} [details]: ${fc.description || fc.flow} (${pack!.name} flow)`, info: `${fc.description || fc.flow}. This is a flow from the “${pack!.name}” site pack.${fc.asks.length ? ` Before it runs, Sqiril Copilot asks you: ${fc.asks.map((q) => q.split("|")[0].trim()).join(" · ")}` : ""}`, run: (a: string) => {
      const asks = fc.asks.length ? `Before doing anything, use ask_user to ask me each of these, one at a time (format "question | option | option"; skip any that I already answered below):\n${fc.asks.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n` : "Use ask_user if you need any detail that is not given below.\n"
      start(a ? `/${fc.command} ${a}` : `/${fc.command}`, `Run the "${fc.flow}" flow of this site's knowledge on the current page: call read_flow with "${fc.flow}" and follow it. ${asks}${a ? `What I already told you: ${a}\n` : ""}Then carry out the flow's steps.`, historyOf())
    } })),
    { name: "activity", hint: "Show what Sqiril did in the browser", info: "Lists the latest clicks, typing, pages opened, commands and saves the copilot made. Actions in private tabs show no address or text. Use /activity clear to erase the log.", run: async (a) => {
      if (/^clear/i.test(a.trim())) { window.sqiril.activityClear(); return say("Activity log cleared.") }
      const l = await window.sqiril.activityList()
      if (!l.length) return say("Nothing logged yet.")
      say(l.slice(0, 25).map((x) => `- ${new Date(x.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })} · **${x.tool.replace(/_/g, " ")}** ${x.what}${x.ok ? "" : ` (failed${x.error ? ": " + x.error : ""})`}${x.url && x.tool !== "navigate" ? ` — ${x.url.slice(0, 60)}` : ""}`).join("\n"))
    } },
    { name: "flows", hint: "/flows [words]: flows for this site; /flows add|run|create <number>", info: "Lists the flows you have for the site in this tab, flows the site publishes that you do not have yet, and tasks the site's guide says are worth a flow. /flows <words> filters. /flows add 3 adds flow 3 to your pack (the pack is created if this site has none); /flows run 3 adds it and runs it; /flows create 5 has the Copilot do task 5 once and saves what worked as a flow.", run: async (a) => {
      if (!/^https:/i.test(url ?? "")) return say("Open a secure (https) website in this tab first. Site packs are only for https sites.", "error")
      type Item = { kind: "mine" | "new" | "wanted"; name: string; description: string; enabled?: boolean; inputs: string[]; from?: string }
      const load = async () => {
        const r = await core.rpc("flows:forUrl", [url], true) as { ok: boolean; reason?: string; host: string; mine: { name: string; description: string; inputs: string[]; enabled: boolean }[]; available: { name: string; description: string; inputs: string[]; from: string }[]; wanted?: { name: string; description: string; inputs: string[] }[] }
        if (!r.ok) throw new Error(r.reason || "Could not read the flows.")
        return { host: r.host, items: [...r.mine.map((f): Item => ({ ...f, kind: "mine" })), ...r.available.map((f): Item => ({ ...f, kind: "new" })), ...(r.wanted ?? []).map((f): Item => ({ ...f, kind: "wanted" }))] }
      }
      try {
        const t = a.trim(), act = /^(add|run|create)\s+(.+)$/i.exec(t)
        const { host, items } = await load()
        if (act) {
          const key = act[2].trim().toLowerCase(), f = /^\d+$/.test(key) ? items[Number(key) - 1] : items.find((x) => x.name.toLowerCase() === key || x.name.toLowerCase().replace(/-/g, " ") === key)
          if (!f) return say(`No flow "${act[2].trim()}" for ${host}. Try /flows to see the numbers.`, "error")
          if (f.kind === "wanted") {
            if (act[1].toLowerCase() !== "create") return say(`**${f.name}** is a task the site lists, not a flow yet. Use /flows create ${f.name} and the Copilot will do it once and save what worked.`, "error")
            const r = await core.rpc("flows:wantedCreate", [url, f.name], true) as { ok: boolean; error?: string }
            return r.ok ? undefined : say(r.error ?? "Could not start that.", "error")
          }
          if (act[1].toLowerCase() === "create") return say(`**${f.name}** already exists. Use /flows run ${f.name}.`, "error")
          if (f.kind === "new") {
            const r = await core.rpc("flows:add", [url, f.name], true) as { ok: boolean; error?: string }
            if (!r.ok) return say(r.error ?? "Could not add that flow.", "error")
            if (act[1].toLowerCase() === "add") return say(`Added **${f.name}** to your ${host} pack. Run it with /flows run ${f.name}, or manage it in Site packs.`)
          } else if (act[1].toLowerCase() === "add") return say(`**${f.name}** is already in your ${host} pack.`)
          if (f.kind === "mine" && f.enabled === false) return say(`**${f.name}** is switched off. Turn it on in Site packs > ${host} > Flows to run it.`, "error")
          return runFlow({ command: "", flow: f.name, asks: [] })
        }
        const words = t.toLowerCase().split(/\s+/).filter(Boolean)
        const hit = (f: Item) => words.every((w) => `${f.name} ${f.description}`.toLowerCase().includes(w))
        const line = (f: Item, i: number) => `${i + 1}. **${f.name.replace(/-/g, " ")}**${f.inputs.length ? ` (${f.inputs.join(", ")})` : ""}${f.enabled === false ? " · off" : ""}${f.description ? `: ${f.description}` : ""}`
        const mine = items.map((f, i) => [f, i] as const).filter(([f]) => f.kind === "mine" && hit(f)), fresh2 = items.map((f, i) => [f, i] as const).filter(([f]) => f.kind === "new" && hit(f)), wanted = items.map((f, i) => [f, i] as const).filter(([f]) => f.kind === "wanted" && hit(f))
        if (!mine.length && !fresh2.length && !wanted.length) return say(items.length ? `No flow for ${host} matches "${t}". /flows lists them all.` : `No flows for ${host} yet. Do a task here and Sqiril saves one, or record one with /record. If the site publishes flows for Sqiril they appear here.`)
        say([`**Flows for ${host}**`, mine.length ? `\nIn your pack (/flows run <number>)\n${mine.map(([f, i]) => line(f, i)).join("\n")}` : "", fresh2.length ? `\nPublished by the site, not in your pack yet (/flows add <number>, or /flows run <number> to add and run)\n${fresh2.map(([f, i]) => line(f, i)).join("\n")}` : "", wanted.length ? `\nTasks the site lists, no flow yet (/flows create <number>: the Copilot does it once and saves what worked)\n${wanted.map(([f, i]) => line(f, i)).join("\n")}` : ""].filter(Boolean).join("\n"))
      } catch (e) { say(String((e as Error).message ?? e), "error") }
    } },
    { name: "find-flow", hint: "/find-flow <what you want to do>: find the flow for a task", info: "Describe the task in your own words, e.g. /find-flow check where my order is. Sqiril ranks the flows of this site (yours, then ones the site publishes) by how well they fit, and says how to run or add the best one. If nothing here fits, it looks at your flows for other sites.", run: async (a) => {
      const t = a.trim()
      if (!t) return say("Say what you want to do, for example /find-flow create an issue.", "error")
      if (!/^https:/i.test(url ?? "")) return say("Open a secure (https) website in this tab first. Site packs are only for https sites.", "error")
      try {
        type F = { name: string; description: string; inputs: string[]; kind: "mine" | "new" | "other"; host: string; enabled?: boolean; score: number }
        const r = await core.rpc("flows:find", [url, t], true) as { ok: boolean; error?: string; host: string; here: F[]; other: F[] }
        if (!r.ok) return say(r.error ?? "Could not search the flows.", "error")
        const row = (f: F, i: number) => `${i + 1}. **${f.name.replace(/-/g, " ")}**${f.inputs.length ? ` (${f.inputs.join(", ")})` : ""}${f.enabled === false ? " · off" : ""}${f.description ? `: ${f.description}` : ""}`
        if (r.here.length) {
          const best = r.here[0]
          return say(`**Flows for "${t}" on ${r.host}**\n\n${r.here.map(row).join("\n")}\n\nBest fit: ${best.kind === "new" ? `published by the site, not in your pack yet. \`/flows run ${best.name}\` adds it and runs it, or \`/flows add ${best.name}\` only adds it` : best.enabled === false ? `**${best.name}**, but it is switched off in Site packs` : `**${best.name}**. Run it with \`/flows run ${best.name}\``}.`)
        }
        if (r.other.length) return say(`No flow for ${r.host} fits "${t}". You have ${r.other.length === 1 ? "one" : "some"} for other sites:\n\n${r.other.map((f, i) => `${i + 1}. **${f.name.replace(/-/g, " ")}** (${f.host})${f.description ? `: ${f.description}` : ""}`).join("\n")}\n\nThey are written for those sites, so open the site first and use /flows there.`)
        say(`No flow fits "${t}" on ${r.host}. Just ask for it: Sqiril does the task and saves a flow for next time, or show it once with /record.`)
      } catch (e) { say(String((e as Error).message ?? e), "error") }
    } },
    { name: "help", hint: "List the commands", info: "Lists every command available on this page, including flow commands from what Sqiril knows about this site.", run: () => say(commands.map((c) => `- \`/${c.name}\`: ${c.hint}`).join("\n")) },
  ]
  const fresh = msgs.length === 1 && msgs[0] === INTRO
  // Every flow of the pack can be started with one click, with or without a slash command.
  const runFlow = (fc: { command: string; flow: string; asks: string[] }, a = "") => {
    const asks = fc.asks.length ? `Before doing anything, use ask_user to ask me each of these, one at a time (format "question | option | option"; skip any that I already answered below):\n${fc.asks.map((q, i) => `${i + 1}. ${q}`).join("\n")}\n` : "Use ask_user if you need any detail that is not given below.\n"
    start(a ? `${fc.flow}: ${a}` : `Run flow: ${fc.flow}`, `Run the "${fc.flow}" flow of this site's knowledge on the current page: call read_flow with "${fc.flow}" and follow it. ${asks}${a ? `What I already told you: ${a}\n` : ""}Then carry out the flow's steps.`, historyOf())
  }
  // An unfinished flow run (saved by the copilot after each step) can be resumed, even after restarting Sqiril.
  const [resumable, setResumable] = useState<{ flow: string; step: number; total: number; notes: string; url: string } | null>(null)
  useEffect(() => { if (!running) window.sqiril.flowRunGet().then(setResumable).catch(() => {}) }, [running, msgs.length === 1])
  // Scheduled tasks that are due: one click runs them (they never start on their own).
  const [dueTasks, setDueTasks] = useState<{ id: string; goal: string; every: string }[]>([])
  const loadDue = () => window.sqiril.scheduleDue().then(setDueTasks).catch(() => {})
  useEffect(() => { void loadDue(); return window.sqiril.onScheduleChanged(() => void loadDue()) }, [])
  const runDue = (t: { id: string; goal: string }) => { window.sqiril.scheduleDone(t.id); setDueTasks((d) => d.filter((x) => x.id !== t.id)); start(`Reminder: ${t.goal.slice(0, 80)}`, t.goal, []) }
  const resumeRun = () => {
    const r = resumable; if (!r) return
    start(`Resume ${r.flow.replace(/-/g, " ")} from step ${r.step + 1}`, `Resume the "${r.flow}" flow of this site's knowledge. It was stopped after step ${r.step}${r.total ? ` of ${r.total}` : ""}.${r.url ? ` It was working on ${r.url}; open that page first if the current tab is not it.` : ""} Call read_flow with "${r.flow}", then continue from step ${r.step + 1} without redoing earlier steps. Notes saved at the time: ${r.notes || "(none)"}. Keep calling flow_progress after each step.`, historyOf())
  }
  const flowItems = (pack?.list ?? []).map((fc) => ({ name: `flow:${fc.flow}`, hint: "", title: fc.flow.replace(/-/g, " "), sub: fc.description || "Flow from this site's pack", fc, run: () => runFlow(fc) }))
  const isFresh = fresh && !showHistory
  const runCmd = (c: { name: string; hint: string; run: (a: string) => void | Promise<void> }) => { if (c.hint.startsWith("/") && !c.name.startsWith("flow:")) { setGoal(`/${c.name} `); setTimeout(() => taRef.current?.focus(), 0) } else { if (!["new", "clear"].includes(c.name)) echo(`/${c.name}`); void c.run("") } }
  const flowCmds = commands.filter((c) => (pack?.commands ?? []).some((fc) => fc.command === c.name))
  const quick = [...flowItems, ...commands.filter((c) => ["summarize", "explain-sitemap"].includes(c.name))].slice(0, 6)
  const starters = [
    ...flowItems.slice(0, 3),
    ...flowCmds.slice(0, 0).map((c) => ({ ...c, title: `/${c.name}`, sub: (pack?.commands ?? []).find((fc) => fc.command === c.name)?.description || "Flow from this site's pack" })),
    ...commands.filter((c) => c.name === "summarize").map((c) => ({ ...c, title: "Summarize this page", sub: "Key points in a few bullets" })),
    ...commands.filter((c) => c.name === "explain-sitemap").map((c) => ({ ...c, title: "Explain this site", sub: "Sections, key pages, where things are" })),
  ].slice(0, 5)
  const typed = /^\/([\w-]*)$/.exec(goal)
  const matches = typed ? commands.filter((c) => c.name.startsWith(typed[1].toLowerCase())) : []
  const [pick, setPick] = useState(0)
  const [busyCmd, setBusyCmd] = useState(false)
  useEffect(() => setPick(0), [goal])
  const VIS = 7 // the list never scrolls: it shows a window of this many commands that follows the highlight
  const winStart = Math.max(0, Math.min(pick - Math.floor(VIS / 2), matches.length - VIS))

  const submit = () => {
    const g = goal.trim()
    if (running) { if (!g) return window.sqiril.stop(); window.sqiril.note(g); setMsgs((m) => [...m, { kind: "user", text: g }]); setGoal(""); return }
    if (!g || busyCmd) return
    const m = /^\/([\w-]+)\s*([\s\S]*)$/.exec(g)
    if (m) {
      const c = commands.find((x) => x.name === m[1].toLowerCase())
      if (c) { setGoal(""); if (!["new", "clear"].includes(c.name)) echo(g); void c.run(m[2].trim()); return }
      say(`Unknown command /${m[1]}. Type /help to see them.`, "error"); setGoal(""); return
    }
    lastGoal.current = g
    start(g, g, historyOf())
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col border-l bg-sidebar">
      {noAgent && (
        <div className="flex items-start gap-2 border-b bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          <span className="grow"><b>No AI agent found on this computer.</b> Sqiril Copilot needs Claude Code, Codex, Gemini CLI, Antigravity or OpenCode installed and signed in. The browser itself works fine without one.</span>
          <button type="button" className="shrink-0 font-medium underline" onClick={() => window.sqiril.openApp("settings")}>Set up</button>
        </div>
      )}
      <div className="flex items-center gap-1.5 border-b px-3 py-2">
        <DropdownMenu>
          <DropdownMenuTrigger disabled={running} render={<button type="button" aria-label="Choose agent" title={running ? "Working on it…" : agent === "general" ? "Ready" : `${agentName} agent`} className="flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-60" />}>
            <span className={cn("size-2 rounded-full", running ? "animate-pulse bg-amber-400" : "bg-emerald-500")} />{agentName}<ChevronDown className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64 overflow-x-hidden">
            <DropdownMenuLabel>Agent</DropdownMenuLabel>
            <div className="px-2.5 pb-1.5 text-[11px] leading-snug text-muted-foreground">All agents use the same browser tools. They differ in how they work and how careful they are.</div>
            {AGENT_LIST.map((a) => (
              <DropdownMenuItem key={a.id} onClick={() => setAgent(a.id)} className="flex-col items-start gap-0 whitespace-normal">
                <span className="flex w-full items-center gap-2 text-sm font-medium">{a.name}{a.id === agent && <Check className="ml-auto size-3.5" />}</span>
                <span className="text-[11px] text-muted-foreground">{a.note}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Tip label="New chat"><button type="button" aria-label="New chat" disabled={running} onClick={newChat}
          className="ml-auto grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40">
          <Plus className="size-4" />
        </button></Tip>
        <Tip label="Chat history"><button type="button" aria-label="Chat history" aria-pressed={showHistory} onClick={openHistory}
          className={cn("grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", showHistory && "bg-muted text-foreground")}>
          <History className="size-4" />
        </button></Tip>
        {location.protocol === "chrome-extension:" && <Tip label="Open the control panel"><button type="button" aria-label="Open the control panel" onClick={() => window.sqiril.openApp("welcome")}
          className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <LayoutDashboard className="size-4" />
        </button></Tip>}
        {onClose && <Tip label="Close chat (the task keeps running)"><button type="button" aria-label="Close chat" onClick={onClose}
          className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <X className="size-4" />
        </button></Tip>}
      </div>

      {rec && (
        <div className="m-3 mb-0 flex flex-col gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm shadow-[0_0_14px_rgba(239,68,68,0.35)] motion-safe:animate-pulse [animation-duration:2.4s]">
          <div className="flex items-center gap-2 font-medium"><span className="size-2.5 rounded-full bg-red-500" />Recording: show me</div>
          <p className="text-[13px]">{rec.task}</p>
          <p className="text-[11px] text-muted-foreground">Do it on the page, then press Done. Passwords are never recorded.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => window.sqiril.stopRecording("done")} className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700">Done</button>
            <button type="button" onClick={() => window.sqiril.stopRecording("cancel")} className="rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-muted">Cancel</button>
          </div>
        </div>
      )}

      {showHistory ? (
        <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-y-auto p-3">
          <input value={histQ} onChange={(e) => setHistQ(e.target.value)} placeholder="Search past chats" spellCheck={false} className="mb-1 h-8 w-full rounded-lg border bg-background px-3 text-xs outline-none focus:border-primary" />
          {past.length === 0 && <p className="p-3 text-xs text-muted-foreground">{histQ ? `No chat mentions “${histQ}”.` : "No saved chats yet. Ask Sqiril Copilot something and it will appear here."}</p>}
          {past.map((c) => (
            <Ctx key={c.id} items={[{ label: "Open chat", icon: MessageSquare, onSelect: () => openChat(c.id) }, "separator", { label: "Delete chat", icon: Trash2, destructive: true, onSelect: () => removeChat(c.id) }]}>
            <div className={cn("group flex items-center gap-1 rounded-lg hover:bg-muted", c.id === chatId && "bg-muted")}>
              <button type="button" onClick={() => openChat(c.id)} className="min-w-0 flex-1 px-3 py-2 text-left">
                <div className="truncate text-[13px] font-medium">{c.title}</div>
                <div className="text-[11px] text-muted-foreground">{new Date(c.updated).toLocaleString()}</div>
              </button>
              <Tip label="Delete chat"><button type="button" aria-label="Delete chat" onClick={() => removeChat(c.id)}
                className="mr-1 grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 hover:text-destructive focus:opacity-100 group-hover:opacity-100">
                <Trash2 className="size-3.5" />
              </button></Tip>
            </div>
            </Ctx>
          ))}
        </div>
      ) : (
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={scroller} onScroll={(e) => { const el = e.currentTarget; const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80; nearEnd.current = near; setShowJump(!near) }}
        className="flex min-w-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto px-4 py-4">
        {isFresh && (
          <div className="animate-in fade-in zoom-in-95 flex flex-1 flex-col items-center justify-center gap-5 py-4 text-center duration-300">
            <div className="relative">
              <div className="absolute inset-0 -z-10 scale-150 rounded-full bg-primary/20 blur-2xl" />
              <Logo className="size-16 rounded-2xl shadow-lg ring-1 ring-border" />
            </div>
            <div className="grid gap-1">
              <h2 className="text-lg font-semibold tracking-tight">Hi, I'm Sqiril</h2>
              <p className="mx-auto max-w-[17rem] text-[13px] text-muted-foreground">Tell me what to do in the browser, or pick a quick start below.</p>
            </div>
            <div className="grid w-full gap-2">
              {dueTasks.slice(0, 3).map((t) => (
                <div key={t.id} className="flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/5 px-3 py-2.5 text-left">
                  <button type="button" onClick={() => runDue(t)} className="grid min-w-0 flex-1 text-left">
                    <span className="truncate text-[13px] font-medium">Reminder ({t.every}): {t.goal}</span>
                    <span className="truncate text-xs text-muted-foreground">Click to run it now.</span>
                  </button>
                  <button type="button" title="Skip this time" onClick={() => { window.sqiril.scheduleDone(t.id); setDueTasks((d) => d.filter((x) => x.id !== t.id)) }} className="shrink-0 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">Skip</button>
                  <button type="button" title="Stop this reminder" onClick={() => { window.sqiril.scheduleRemove(t.id); setDueTasks((d) => d.filter((x) => x.id !== t.id)) }} className="shrink-0 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">Cancel</button>
                </div>
              ))}
              {resumable && (
                <div className="flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/5 px-3 py-2.5 text-left">
                  <button type="button" onClick={resumeRun} className="grid min-w-0 flex-1 text-left">
                    <span className="truncate text-[13px] font-medium">Resume {resumable.flow.replace(/-/g, " ")}</span>
                    <span className="truncate text-xs text-muted-foreground">Stopped after step {resumable.step}{resumable.total ? ` of ${resumable.total}` : ""}. Continue from step {resumable.step + 1}.</span>
                  </button>
                  <button type="button" title="Discard" onClick={() => { window.sqiril.flowRunClear(); setResumable(null) }} className="shrink-0 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">Discard</button>
                </div>
              )}
              {starters.map((c) => { const Icon = CMD_ICON[c.name] ?? Zap; return (
                <button key={c.name} type="button" onClick={() => runCmd(c)}
                  className="group flex items-center gap-3 rounded-xl border bg-card/60 px-3 py-2.5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card hover:shadow-md active:translate-y-0">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground"><Icon className="size-4" /></span>
                  <span className="grid min-w-0"><span className="truncate text-[13px] font-medium">{c.title}</span><span className="truncate text-xs text-muted-foreground">{c.sub}</span></span>
                  <ChevronRight className="ml-auto size-4 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5" />
                </button>) })}
            </div>
            <button type="button" onClick={() => taRef.current?.focus()} className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">or just type below · <kbd className="rounded border px-1 font-mono text-[10px]">/</kbd> for all commands</button>
          </div>
        )}
        {!isFresh && items.map((it, i) =>
          it.type === "work" ? (
            <Work key={i} item={it} live={running && i === items.length - 1} onAnswer={answerApproval} onReply={replyQuestion} />
          ) : (
            <div key={i} className={cn(wrap, "animate-in fade-in slide-in-from-bottom-1 text-[13px] leading-relaxed duration-200",
              it.kind === "user" && "max-w-[88%] self-end rounded-2xl rounded-br-sm bg-gradient-to-br from-primary to-primary/80 px-3.5 py-2 text-primary-foreground shadow-sm",
              it.kind === "assistant" && "whitespace-normal",
              it.kind === "error" && "rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive")}>
              {it.kind === "error" ? (
                <div className="grid gap-1.5">
                  <span className="font-medium">Something went wrong</span>
                  <span className="text-xs opacity-90">{it.text}</span>
                  {!running && lastGoal.current && i === items.length - 1 && (
                    <button type="button" onClick={() => { setGoal(lastGoal.current); taRef.current?.focus() }} className="w-fit rounded-full border border-destructive/40 px-2.5 py-0.5 text-xs font-medium hover:bg-destructive/10">Put my last request back to try again</button>
                  )}
                </div>
              ) : it.kind === "assistant" ? <Reply text={it.text} onRateDown={rateable && !running && i === lastReply ? () => window.sqiril.rateDown() : undefined} /> : it.text}
            </div>
          ))}
        {!isFresh && running && items[items.length - 1]?.type !== "work" && <Work item={{ type: "work", steps: [] }} live onAnswer={answerApproval} onReply={replyQuestion} />}
        <div ref={end} />
      </div>
      {showJump && (
        <button type="button" onClick={() => end.current?.scrollIntoView({ block: "end", behavior: "smooth" })} aria-label="Jump to latest"
          className="animate-in fade-in zoom-in-90 absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border bg-popover px-3 py-1 text-xs font-medium shadow-lg transition-transform hover:scale-105">
          <ArrowDown className="size-3.5" />Latest
        </button>
      )}
      </div>
      )}

      <form className="relative p-3" onSubmit={(e) => { e.preventDefault(); submit() }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true) } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setDragging(false); void window.sqiril.filesAddDropped(e.dataTransfer.files).then(addFiles) }}>
        {matches.length > 0 && (
          <div role="listbox" className="animate-in fade-in slide-in-from-bottom-2 absolute right-3 bottom-[calc(100%-0.5rem)] left-3 z-20 origin-bottom rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg duration-150">
            {matches.map((c, i) => i >= winStart && i < winStart + VIS && (
              <Tip key={c.name} side="left" label={c.info || c.hint}><button type="button" role="option" aria-selected={i === pick} onMouseEnter={() => setPick(i)}
                onClick={() => { setGoal(`/${c.name}${c.hint.startsWith("/") ? " " : ""}`); if (!c.hint.startsWith("/")) setTimeout(() => document.querySelector<HTMLFormElement>("form")?.requestSubmit(), 0) }}
                className={cn("flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-[13px]", i === pick && "bg-accent text-accent-foreground")}>
                {(() => { const Icon = CMD_ICON[c.name] ?? Zap; return <Icon className={cn("size-3.5 shrink-0 self-center", i === pick ? "text-primary" : "text-muted-foreground")} /> })()}
                <span className="font-medium">/{c.name}</span><span className="truncate text-xs text-muted-foreground">{c.hint}</span>
              </button></Tip>
            ))}
            <p className="px-2 pt-1 pb-0.5 text-[10px] text-muted-foreground/70">↑↓ choose · Tab complete · Esc close{matches.length > VIS && ` · ${pick + 1} of ${matches.length}`}</p>
          </div>
        )}
        <ControlBar running={running} paused={paused} />
        {!running && !goal && !isFresh && !showHistory && quick.length > 0 && (
          <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {quick.map((c) => { const Icon = CMD_ICON[c.name] ?? Zap; const isFlow = c.name.startsWith("flow:"); return (
              <button key={c.name} type="button" title={(c as { sub?: string }).sub ?? (c as { info?: string }).info ?? c.hint} onClick={() => runCmd(c)}
                className={cn("flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all hover:-translate-y-px hover:shadow-sm active:translate-y-0", isFlow ? "border-primary/30 bg-primary/10 text-primary hover:bg-primary/15" : "bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground")}>
                <Icon className="size-3" />{isFlow ? (c as { title: string }).title : `/${c.name}`}
              </button>) })}
          </div>
        )}
        <div className={cn("rounded-lg border bg-background shadow-sm transition-all focus-within:border-primary/50 focus-within:shadow-md focus-within:ring-4 focus-within:ring-primary/10", dragging && "border-primary ring-4 ring-primary/20")}>
          <textarea
            ref={taRef}
            value={goal}
            rows={2}
            placeholder={busyCmd ? "Compacting…" : running ? "Add or change something while I work…" : "What should I do?  (/ for commands)"}
            className="max-h-40 min-h-[2.75rem] w-full resize-none bg-transparent px-2.5 pt-2 pb-1 text-[13px] outline-none field-sizing-content placeholder:text-muted-foreground"
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (matches.length) {
                if (e.key === "ArrowDown") { e.preventDefault(); setPick((p) => (p + 1) % matches.length); return }
                if (e.key === "ArrowUp") { e.preventDefault(); setPick((p) => (p - 1 + matches.length) % matches.length); return }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && matches[pick].name !== typed?.[1])) { e.preventDefault(); setGoal(`/${matches[pick].name}${matches[pick].hint.startsWith("/") ? " " : ""}`); return }
                if (e.key === "Escape") { setGoal(""); return }
              }
              if (e.key === "Escape" && running && !goal.trim()) { e.preventDefault(); window.sqiril.stop(); return }
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit() }
            }}
          />
          <div className="flex items-center gap-1.5 px-1.5 pb-1.5">
            <ModelPick provider={provider} found={found} disabled={running} />
            <SubModelPick provider={provider} models={models} disabled={running} />
            {pack && (
              <span className="inline-flex h-6 min-w-0 shrink items-center gap-1 rounded-md bg-primary/10 px-2 text-[11px] font-medium text-primary" title={`The “${pack.name}” site pack is active on this page: Sqiril Copilot knows this site${pack.flows ? ` and ${pack.flows} flow${pack.flows === 1 ? "" : "s"}` : ""}.`}>
                <Package className="size-3 shrink-0" /><span className="truncate">{pack.name}</span>{pack.flows > 0 && <span className="shrink-0 opacity-70">· {pack.flows}</span>}
              </span>
            )}
            <div className="ml-auto flex items-center gap-1">
              <Tip label="Add a file (resume, ID...) for the Copilot to attach when a page asks"><button type="button" aria-label="Add a file" onClick={() => { void window.sqiril.filesAdd().then(addFiles) }}
                className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition-all hover:bg-accent hover:text-foreground active:scale-95"><Paperclip className="size-4" /></button></Tip>
              <Tip label={running ? (goal.trim() ? "Send now (Sqiril sees it at its next step)" : "Stop") : "Send"}><button type="submit" aria-label={running && !goal.trim() ? "Stop" : "Send"} disabled={!running && !goal.trim()}
              className={cn("grid size-8 shrink-0 place-items-center rounded-md transition-all active:scale-95 disabled:opacity-30",
                running ? "bg-foreground text-background" : "bg-primary text-primary-foreground hover:opacity-90")}>
              {running && !goal.trim() ? <Square className="size-3.5 fill-current" /> : <ArrowUp className="size-4" />}
            </button></Tip>
            </div>
          </div>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2 px-1 text-[10px] text-muted-foreground">
          <span className="truncate">Enter to send · Shift+Enter for a new line</span>
          {usage.tokens > 0 && <span className="shrink-0 tabular-nums" title={`This chat: ${usage.sent.toLocaleString()} tokens sent (including cached), ${usage.out.toLocaleString()} received. Cost is an estimate; see Settings → Usage.`}>{fmtTokens(usage.tokens)} tokens{usage.cost > 0 ? ` · ${fmtCost(usage.cost, usage.unpriced)}` : ""}</span>}
        </div>
      </form>
    </div>
  )
}
