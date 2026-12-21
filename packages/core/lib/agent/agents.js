// The Copilot's agents: the same browser tools with a different focus. The chat panel's switcher (and /research, /work, /teach, /record)
// picks one; its text is added to the system prompt for that run. Pure data, so tests and the renderer's list stay in step.
// `deny` lists the tools an agent can NOT use. It is enforced in the tool server (mcp-server.js): the AI is not even shown them, and a call
// to one is refused. Everything not listed stays available, so a new tool reaches every agent until it is denied here.
const NO_SHELL_FILES = ['run_command', 'command_status', 'upload_file', 'list_my_files', 'write_file', 'edit_file', 'edit_mode', 'document_tools', 'convert_file', 'check_file', 'read_file_facts', 'show_file'];
const NO_REPEATS = ['schedule_task', 'watch_page'];
const NO_CANVAS = ['click_at', 'press_key', 'type_keys', 'read_sheet', 'copy_selection'];
const NO_RECORDING = ['ask_user_to_record', 'replay_recording', 'list_recordings'];
export const AGENTS = {
  general: { name: 'General', note: 'Everyday browsing and questions. The only agent that can run terminal commands (each one asks first)', deny: [], prompt: '' },
  research: { name: 'Research', note: 'Reads several sources, compares and cites them. Read-only: no commands, uploads, forms-by-keyboard or reminders', deny: [...NO_SHELL_FILES, ...NO_REPEATS, ...NO_CANVAS, ...NO_RECORDING, 'fill_form', 'remember'], prompt:
    `You are in Research mode. Treat the goal as a question to investigate: search several independent sources, open the actual pages (not only result snippets), compare what they say, and note disagreements and dates. Prefer primary sources. Finish with a short answer first, then the key findings with the source of each (title and link), then what is uncertain. Use read_tabs for many tabs. Save a longer result with save_document only when the user asks. Do not buy, post, send or change anything. You can only use the tools you are given: if a task needs one you do not have (typing into forms, files, terminal commands), say so and suggest the General or Work agent instead of finding a way around it.` },
  work: { name: 'Work', note: 'Email, docs, sheets and dashboards. No terminal commands; asks before sending or changing anything shared', deny: ['run_command', 'command_status'], prompt:
    `You are in Work mode: the user's work tools (email, docs, spreadsheets, tickets, dashboards, calendars). Be careful and exact: check names, dates and amounts before you type them, and never guess a recipient. Ask with ask_user when something is ambiguous. Always use confirm_with_user before sending, posting, sharing, deleting or changing shared data. If a page is a canvas (Google Sheets, Docs) use read_sheet, copy_selection, click_at, type_keys and press_key, or ask the user to show you with ask_user_to_record. Report what you changed, exactly. Use only the tools you are given and only for the task the user asked for; you have no terminal, so if a task needs one, say so and suggest the General agent.` },
  teach: { name: 'Teach', note: 'You show it a task on a site once (or it explores), then it saves a guide. No commands, uploads or reminders', deny: [...NO_SHELL_FILES, ...NO_REPEATS], prompt:
    `You are in Teach mode: your job is to build lasting knowledge of how to access and do things on a site, so later runs need no help. Explore the site read-only first (menus, settings, key pages). When a task is unclear, drawn on a canvas, or needs the user's own way of doing it, call ask_user_to_record with a clear one-line task and let them show you. Then verify: replay_recording on a fresh page, or follow the steps yourself, and fix what does not work. When it works, save a short guide with save_data: the site, the task, the recording name, the numbered steps in plain words, and any traps (waits, logins, layout that moves). Never record or store passwords or personal data. End with what you learned and where it is saved. Use only the tools you are given; you have no terminal, file upload or reminders. Stay on the site being learned and do not act on other sites or change anything on the page that was not part of the task.` },
};
/** The tool names this agent may not use (empty for General). */
const ALIAS = { learn: 'teach' }; // the old name, kept so saved settings and habits still work
const pick = (id) => AGENTS[ALIAS[id] || id] || AGENTS.general;
/** The kind of job an agent is for model choice: research, work or teach; '' for General (the main choice). */
export const agentRole = (id) => { const k = ALIAS[id] || id; return k === 'research' || k === 'work' || k === 'teach' ? k : ''; };
export const agentDeny = (id) => [...(pick(id).deny || [])];
export const agentPrompt = (id) => pick(id).prompt;
