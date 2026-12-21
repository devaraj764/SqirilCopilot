export interface TabInfo { id: number; title: string; url: string; active: boolean; private?: boolean; pinned?: boolean; muted?: boolean; audible?: boolean; group?: string; asleep?: boolean; split?: boolean; working?: boolean; loading?: boolean }
export interface NavInfo { url: string; loading: boolean; canBack?: boolean; canForward?: boolean; starred?: boolean; zoom?: number; store?: { id: string; name: string; installed: boolean } | null; pack?: { name: string; operations: number; list?: { name: string; id: string; description: string; inputs: string[] }[]; commands?: { command: string; flow: string; description: string; asks: string[] }[] } | null }
export interface AgentEvent { kind: 'action' | 'thinking' | 'final' | 'error' | 'status' | 'done' | 'usage' | 'approval' | 'approval-done' | 'paused' | 'file' | 'msg' | 'state' | 'plan-step'; text: string }
export interface UsageTotals { input: number; output: number; cached: number; total: number; cost: number; partial: boolean }
export interface UsageSummary { today: UsageTotals; week: UsageTotals; month: UsageTotals; models: { provider: string; model: string; tokens: number; cost: number }[] }
export interface ChromeProfile { dir: string; name: string; email: string; hasData: boolean }
export interface ChromePreview { bookmarks: number; history: number; homepage: string; search: { name: string; url: string } | null; extensions: { id: string; name: string }[] }
export interface SearchEngine { id: string; name: string; url: string; note: string }
export interface ConnectInfo { enabled: boolean; url: string; token: string }
export type Provider = 'claude-code' | 'codex' | 'antigravity' | 'opencode' | 'gemini' | 'api'
export type RoleId = 'research' | 'work' | 'teach' | 'background'
export interface RoleChoice { provider: Provider; model: string; connection: string }
export interface ApiConnection { id: string; name: string; url: string; model: string; keySet: boolean }
export interface ModelInfo { id: string; name: string; note: string; size?: number; chat?: boolean; context?: number; tools?: boolean | null }
export interface OllamaStatus { running: boolean; url: string; models: ModelInfo[] }
export interface PublicSettings {
  provider: Provider
  apiUrl: string
  apiModel: string
  apiKeySet: boolean
  apiConnections: ApiConnection[]
  apiActive: string
  roleModels: Partial<Record<RoleId, RoleChoice>>
  models: Partial<Record<Provider, string>>
  terminalMode: 'ask' | 'auto'
  commandRules: string[]
  permissions: string[]
  homepage: string
  searchUrl: string
  searchName: string
  learnFromChats: boolean
  onboarded: boolean
  semanticSearch: boolean
  embedModel: string
  rememberPages: boolean
  restoreTabs: boolean
  sleepTabs: boolean
  sleepMinutes: number
  blockTrackers: boolean
  offerPasswords: boolean
  selectionBar?: boolean
  bookmarksBar: boolean
  autoUpdate: boolean
  problemAlerts?: boolean
  siteGuides?: boolean
  checkSiteRules?: boolean
  allowScripts?: boolean
}
export interface KbEntry { id: number; kind: 'page' | 'skill' | 'doc' | 'data' | 'episode'; title: string; url: string; preview: string; size: number; created: number; source: string; use_count: number; last_used: number; shelved?: number }
export type EntityType = 'person' | 'organization' | 'place' | 'site' | 'project' | 'product' | 'topic' | 'thing'
export interface MemEntity { id: number; name: string; type: EntityType; aliases: string; created: number; updated: number; use_count: number; last_used: number; relations: number; keywords: number; items: number }
export interface MemRelation { id: number; subj: number; subj_name: string; subj_type: EntityType; pred: string; obj: number; obj_name: string | null; obj_type: EntityType | null; value: string; text: string; source: 'user' | 'inferred' | 'file'; evidence?: string; locator?: string; confidence: number; pinned: number; shelved?: number; expires: number; created: number; updated: number; use_count: number; last_used: number }
export interface MemEntityDetail extends Omit<MemEntity, 'relations' | 'keywords' | 'items'> { relations: MemRelation[]; keywords: { word: string; source: string }[]; items: { id: number; kind: string; title: string; url: string; created: number }[] }
/** One page of a list that can be large, with how many there are in all. */
export interface Paged<T> { rows: T[]; total: number }
export interface SiteSummary { host: string; count: number; tips: number; pages: number; other: number; last: number; notes: string[] }
/** The numbers on the Brain page. */
export interface GraphNode { id: number; name: string; type: EntityType; subtype: string; relations: number; facts: number }
export interface GraphEdge { id: number; source: number; target: number; pred: string; text: string; pinned: number; kind: string; confidence: number; evidence: string; locator: string }
export interface MemGraph { nodes: GraphNode[]; edges: GraphEdge[]; total: number; shown: number }
export interface BrainCounts { tasks: number; docs: number; sites: number; entities: number; byType: Partial<Record<EntityType, number>>; relations: number; keywords: number; you: { facts: number; pinned: number } }
export interface MemKeyword { word: string; entities: { id: number; name: string; type: EntityType; source: string }[] }
export interface PageWatch { id: string; url: string; title: string; selector: string; kind: 'change' | 'contains' | 'gone' | 'below' | 'above'; text: string; value: number | null; every: number; created: number; next: number; checked: number; error: string; number: number | null; hit: boolean }
export interface ScheduledTask { id: string; goal: string; every: 'hourly' | 'daily' | 'weekly'; next: number }
type Res = { ok: boolean; error?: string; id?: number }
/** One row of the file manager: a My files file, one attached in a chat, or one the Copilot made. */
export interface ManagedFile { ref: string; source: 'my' | 'chat' | 'made'; name: string; label: string; note: string; size: number; at: number; missing: boolean; inBrain: boolean; chatId: string; chatTitle: string }
export interface MyFile { id: string; inBrain: boolean; label: string; note: string; name: string; size: number; added: number; missing: boolean }
export interface DownloadItem { id: number; name: string; path: string; url: string; size: number; at: number; state: 'progress' | 'done' | 'failed' | 'cancelled'; received: number; total: number; exists: boolean }
export type MenuNode = { type?: "separator"; label?: string; sublabel?: string; enabled?: boolean; checked?: boolean; accel?: string; danger?: boolean; icon?: string; id?: number; sub?: MenuNode[] }
export interface Problem { kind: string; message: string; stack: string; at: number; count: number }

export interface SavedAddress { id?: number; label: string; name: string; organization: string; email: string; phone: string; line1: string; line2: string; city: string; region: string; postal: string; country: string }
export interface SavedCard { id: number; name: string; last4: string; brand: string; exp_month: number; exp_year: number }
export interface UpdateState {
  status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  current: string
  latest: { version: string; name: string; notes: string; page: string; asset: { name: string; size: number } | null } | null
  received: number
  total: number
  error: string
  checked: number
  kind: '' | 'setup' | 'appimage' | 'deb' | 'dmg' | 'npm'
  canInstall: boolean
}
export interface SqirilApi {
  ready(): void
  onMenuShow(cb: (m: { items: MenuNode[]; x: number; y: number; title: string }) => void): () => void
  menuPick(id: number): void
  menuClose(): void
  go(url: string, fromBar?: boolean): void
  back(): void
  forward(): void
  reload(): void
  newTab(priv?: boolean): void
  switchTab(id: number): void
  closeTab(id: number): void
  run(goal: string, history?: { role: "user" | "assistant"; text: string }[], agent?: string, opts?: { noMemory?: boolean; msgId?: string; chatId?: string }): void
  brainRev(): Promise<number>
  brainCounts(): Promise<BrainCounts>
  kbPage(a: { tab: "tasks" | "docs"; sort?: string; q?: string; offset?: number; limit?: number }): Promise<Paged<KbEntry>>
  kbSites(a?: { sort?: string; q?: string; offset?: number; limit?: number }): Promise<Paged<SiteSummary>>
  kbSite(host: string, a?: { offset?: number; limit?: number }): Promise<Paged<KbEntry>>
  kbForgetSite(host: string): Promise<{ removed: number }>
  brainSemantic(): Promise<SemanticStatus>
  brainSemanticRemove(): Promise<{ ok: boolean; status?: SemanticStatus; error?: string }>
  brainSemanticSet(a: { enabled?: boolean; model?: string; unloadMin?: number }): Promise<{ ok: boolean; status?: SemanticStatus; error?: string }>
  kbGet(id: number): Promise<{ title: string; content: string; kind: string; url: string } | null>
  kbExport(id: number): Promise<{ ok: boolean; path?: string; error?: string }>
  kbSearch(q: string): Promise<{ id: number; kind: string; title: string; url: string; snippet: string }[]>
  kbSavePage(): Promise<{ ok: boolean; error?: string; title?: string }>
  kbTidy(): Promise<{ ok: boolean; error?: string; before?: number; after?: number; faded?: number; habits?: number; joined?: number; dropped?: number; merged?: number }>
  compactChat(history: { role: string; text: string }[]): Promise<{ ok: boolean; summary?: string; error?: string }>
  usageGet(): Promise<UsageSummary>
  usageReset(): Promise<void>
  kbEdit(id: number, text: string): Promise<{ ok: boolean; error?: string }>
  memGraph(a?: { limit?: number; q?: string }): Promise<MemGraph>
  memEntitiesPage(a?: { type?: EntityType | ""; sort?: string; q?: string; offset?: number; limit?: number }): Promise<Paged<MemEntity>>
  memEntity(id: number): Promise<MemEntityDetail | null>
  memRelationsPage(a?: { sort?: string; q?: string; offset?: number; limit?: number }): Promise<Paged<MemRelation>>
  memKeywordsPage(a?: { sort?: string; q?: string; offset?: number; limit?: number }): Promise<Paged<MemKeyword>>
  memSearch(q: string): Promise<{ entities: { id: number; name: string; type: EntityType }[]; relations: MemRelation[]; items: { id: number; kind: string; title: string; url: string; snippet: string; byMeaning?: boolean }[] }>
  memRemember(text: string): Promise<Res>
  memRelate(r: { subject?: string; relation: string; object?: string; objectType?: EntityType; value?: string; text?: string }): Promise<Res>
  memAddEntity(name: string, type: EntityType): Promise<Res>
  memRenameEntity(id: number, name: string, type?: EntityType): Promise<Res>
  memMergeEntities(ids: number[], into: number): Promise<Res>
  memDeleteEntity(id: number): Promise<Res>
  memAddKeyword(eid: number, word: string): Promise<Res & { added?: number }>
  memRemoveKeyword(eid: number, word: string): Promise<void>
  memEditRelation(id: number, text: string): Promise<Res>
  memPinRelation(id: number, on: boolean): Promise<void>
  memConfirmRelation(id: number): Promise<void>
  memRelationHistory(id: number): Promise<{ id: number; text: string; created: number }[]>
  memDeleteRelation(id: number): Promise<void>
  memShelveRelation(id: number, on: boolean): Promise<void>
  memShelveEntity(id: number, on: boolean): Promise<Res & { changed?: number }>
  memShelved(): Promise<MemRelation[]>
  memConflicts(): Promise<MemRelation[][]>
  memKeepOnly(id: number): Promise<Res & { replaced?: number }>
  memLastRecall(): Promise<{ goal: string; at: number; relations: MemRelation[]; items: { id: number; kind: string; title: string }[] }>
  kbDelete(id: number): Promise<void>
  kbShelve(id: number, on: boolean): Promise<void>
  kbClear(): Promise<void>
  stop(): void
  pause(takeOver?: boolean): void
  resume(): void
  controlledTabs(): Promise<{ tabs: { id: number; title: string; url: string }[]; current: number | null }>
  releaseTab(id: number): Promise<{ ok: boolean }>
  note(text: string, id?: string): void
  agentModels(provider: Provider): Promise<{ id: string; name: string; note: string }[]>
  connectionModels(id: string): Promise<ModelInfo[]>
  detectOllama(): Promise<OllamaStatus>
  detectAgents(): Promise<Record<Provider, string | null>>
  installAgent(id: Provider): Promise<{ ok: boolean; opened?: string; output: string; error?: string; hint?: string }>
  chromeProfiles(): Promise<{ ok: boolean; error?: string; profiles?: ChromeProfile[] }>
  chromePreview(dir: string): Promise<{ ok: boolean; error?: string } & Partial<ChromePreview>>
  chromeImportData(o: { dir: string; bookmarks: boolean; history: boolean; homepage: boolean; search: boolean; extensions: string[] }): Promise<{ ok: boolean; error?: string; bookmarks?: number; history?: number; homepage?: string; search?: string; extensions?: string[]; failed?: { name: string; error: string }[] }>
  chromePasswordsCsv(): Promise<{ ok: boolean; error?: string; added?: number; updated?: number; same?: number; skipped?: number; file?: string }>
  chromeDeleteCsv(): Promise<{ ok: boolean; error?: string }>
  searchEngines(): Promise<SearchEngine[]>
  onStats(cb: (s: { cpu: number; mem: number; parts: { label: string; mb: number }[] }) => void): () => void
  chatVisible(open: boolean, width?: number): void
  chatsList(): Promise<{ id: string; title: string; updated: number; folder: string }[]>
  chatsSearch(q: string): Promise<{ id: string; title: string; updated: number; folder: string }[]>
  chatFolders(): Promise<{ id: string; name: string; n: number }[]>
  chatFolderCreate(name: string): Promise<{ ok: boolean; id?: string; error?: string }>
  chatFolderRename(id: string, name: string): Promise<{ ok: boolean; error?: string }>
  chatFolderDelete(id: string): Promise<{ ok: boolean }>
  chatMove(id: string, folder: string): Promise<{ ok: boolean; error?: string }>
  chatsGet(id: string): Promise<{ kind: string; text: string }[] | null>
  chatsSave(c: { id: string; title: string; messages: unknown[]; folder?: string }): Promise<void>
  chatsDelete(id: string): Promise<void>
  chromeStatus(): Promise<{ cookies: number; sites: number; google: boolean; top: { site: string; n: number }[] }>
  chromeSignOut(): Promise<{ ok: boolean; error?: string }>
  getConnect(): Promise<ConnectInfo>
  setConnect(on: boolean): Promise<ConnectInfo>
  activityList(): Promise<{ tool: string; what: string; url: string; ok: boolean; error?: string; at: number }[]>
  activityClear(): void
  scheduleDue(): Promise<{ id: string; goal: string; every: string }[]>
  scheduleDone(id: string): void
  scheduleRemove(id: string): void
  scheduleList(): Promise<ScheduledTask[]>
  scheduleAdd(goal: string, every: string): Promise<{ ok: boolean; error?: string }>
  scheduleUpdate(id: string, patch: { goal?: string; every?: string }): Promise<{ ok: boolean; error?: string }>
  scheduleRunNow(id: string): void
  onScheduleChanged(cb: () => void): () => void
  watchList(): Promise<PageWatch[]>
  watchRemove(id: string): void
  watchUpdate(id: string, p: { every: number }): Promise<{ ok: boolean; error?: string }>
  watchCheckNow(id: string): void
  onWatchChanged(cb: () => void): () => void
  flowRunGet(): Promise<{ flow: string; step: number; total: number; notes: string; url: string; at: number } | null>
  flowRunClear(): void
  answerApproval(id: string, decision: 'once' | 'always' | 'session' | 'deny'): void
  replyQuestion: (id: string, text: string) => void
  getMode(): Promise<{ dev: boolean; profile: string }>
  getSettings(): Promise<PublicSettings>
  setSettings(p: Omit<Partial<PublicSettings>, 'apiConnections'> & { apiKey?: string; apiKeys?: Record<string, string>; apiConnections?: { id?: string; name: string; url: string; model?: string }[] }): Promise<{ ok: boolean; error?: string; settings?: PublicSettings }>
  setDark(dark: boolean): void
  onOverlaySnap(cb: (dataUrl: string | null) => void): () => void
  askSqiril(text: string): void
  openApp(name: `files/${string}` | 'settings' | 'ai' | 'memory' | 'reminders' | 'welcome' | 'overview' | 'brain' | 'packs' | 'usage' | 'files' | 'chats' | 'activity' | 'apps' | 'connectors' | 'webtest' | 'mcp' | 'mcpservers' | 'updates' | 'setup' | 'health' | 'settings#profiles' | 'settings#browsing' | 'settings#extensions' | 'knowledge' | 'history' | 'downloads' | 'bookmarks' | 'clear' | 'passwords'): void
  shotData(name: string): Promise<string | null>
  docOpen(id: number): void
  closeSelf(): void
  sitesTop(): Promise<{ home: string; homeIcon: string; sites: { host: string; url: string; title: string; icon: string }[] }>
  sitesRemove(host: string): void
  resumeChat(id: string): void
  onChatOpen(cb: (id: string) => void): () => void
  onChatToggle(cb: () => void): () => void
  onChatAsk(cb: (a: { shown: string; task: string }) => void): () => void
  settingsChanged(): void
  onSettingsPush(cb: (s: PublicSettings) => void): () => void
  onOpenSettings(cb: () => void): () => void
  pinTab(id: number): void
  splitTab(id: number): void
  muteTab(id: number): void
  duplicateTab(id: number): void
  moveTab(id: number, to: number): void
  closeOthers(id: number): void
  onTabs(cb: (t: TabInfo[]) => void): () => void
  onChatSet(cb: (open: boolean) => void): () => void
  onNav(cb: (n: NavInfo) => void): () => void
  onAgent(cb: (e: AgentEvent) => void): () => void
  onRecording(cb: (s: { on: boolean; task?: string }) => void): () => void
  stopRecording(kind: "done" | "cancel"): void
  historyList(q?: string): Promise<{ id: number; url: string; title: string; at: number }[]>
  historyRemove(id: number): void
  historyClear(): void
  downloadsList(): Promise<DownloadItem[]>
  connectorsList(): Promise<Connector[]>
  connectorsConnect(id: string): Promise<{ ok: boolean; error?: string; status?: string }>
  connectorsConnectCustom(name: string, host: string): Promise<{ ok: boolean; error?: string; status?: string }>
  connectorsTest(id: string): Promise<{ ok: boolean; status: number; note: string }>
  connectorsSaveKey(id: string, key: string): Promise<{ ok: boolean; status: number; note: string }>
  connectorsGuide(id: string): Promise<string>
  connectorsRemove(id: string): Promise<boolean>
  filesList(): Promise<MyFile[]>
  filesAdd(): Promise<{ ok: boolean; added: string[]; errors: string[] }>
  filesAddDropped(files: File[] | FileList): Promise<{ ok: boolean; added: string[]; errors: string[] }>
  filesUpdate(id: string, p: { label?: string; note?: string }): Promise<{ ok: boolean; error?: string }>
  filesRemove(id: string): Promise<void>
  filesShow(id: string): Promise<void | { ok: boolean }>
  filesAll(): Promise<ManagedFile[]>
  filesDelete(refs: string[]): Promise<{ ok: boolean; deleted: number }>
  filesReveal(ref: string): Promise<{ ok: boolean }>
  chatFilesAdd(chatId: string, files: File[] | FileList): Promise<{ ok: boolean; files: (import('@/components/chat/attachments').Pending & { from: number })[]; errors: string[] }>
  chatFileRead(chatId: string, id: string): Promise<{ ok: boolean; error?: string; name?: string; size?: number; mime?: string; data?: string }>
  chatFileRemove(chatId: string, id: string): Promise<void>
  chatFileSave(chatId: string, id: string, text: string): Promise<{ ok: boolean; error?: string; size?: number }>
  chatFileSaveOffice(chatId: string, id: string, payload: OfficeEdits): Promise<{ ok: boolean; error?: string; size?: number; missing?: string[] }>
  chatFilesRecent(): Promise<{ ref: string; name: string; size: number; at: number; from: string; note: string }[]>
  chatFilesAttach(chatId: string, refs: string[]): Promise<{ ok: boolean; files: import('@/components/chat/attachments').Pending[]; errors: string[] }>
  filesSave(id: string, text: string): Promise<{ ok: boolean; error?: string; size?: number }>
  filesConvert(target: { kind: 'my'; id: string } | { kind: 'chat'; chat: string; id: string }, to: 'docx' | 'pdf' | 'md' | 'txt' | 'html'): Promise<{ ok: boolean; error?: string; chat?: string; id?: string; name?: string }>
  filesSaveOffice(id: string, payload: OfficeEdits): Promise<{ ok: boolean; error?: string; size?: number; missing?: string[] }>
  filesRead(id: string): Promise<{ ok: boolean; error?: string; name?: string; size?: number; mime?: string; data?: string }>
  downloadsOpen(id: number): void
  downloadsShow(id: number): void
  downloadsCancel(id: number): void
  downloadsRemove(id: number): void
  downloadsClear(): void
  findRun(text: string, forward?: boolean, next?: boolean): void
  moreMenu(x: number, y: number): void
  menuState(): Promise<MoreState | null>
  menuDo(id: string, arg?: string): void
  bookmarksList(q?: string): Promise<{ id: number; url: string; title: string; at: number; folder: string }[]>
  bookmarksFolders(): Promise<string[]>
  bookmarksSetFolder(id: number, folder: string): void
  bookmarksMenu(kind: 'folder' | 'item', arg: string | number, x: number, y: number): void
  bookmarksRemove(id: number): void
  bookmarksToggle(): void
  zoomReset(): void
  profList(): Promise<ProfList>
  profCreate(name: string): Promise<{ ok: boolean; error?: string } & Partial<ProfList>>
  profOpen(name: string): void
  profSet(o: { default?: string; ask?: boolean; color?: [string, string] }): void
  profRemove(name: string): Promise<{ ok: boolean; error?: string } & Partial<ProfList>>
  packsList(): Promise<SitePack[]>
  skillText(): Promise<string>
  mcpStatus(): Promise<Record<Provider, { mcp: boolean; skill: boolean }>>
  mcpRemove(id: Provider): Promise<{ ok: boolean; error?: string }>
  mcpSpec(): Promise<{ command: string; args: string[]; env: Record<string, string> } | null>
  mcpInstall(id: Provider): Promise<{ ok: boolean; error?: string; path?: string }>
  skillInstall(id: Provider): Promise<{ ok: boolean; error?: string; path?: string }>
  packsRemove(path: string): Promise<{ ok: boolean; error?: string }>
  packsEnable(path: string, on: boolean): void
  packsTipRemove(path: string, text: string): Promise<{ ok: boolean; error?: string }>
  packsShortcutRemove(path: string, url: string): Promise<{ ok: boolean; error?: string }>
  packsReveal(path: string): void
  packsImportProject(): Promise<{ ok: boolean; error?: string; dir?: string; name?: string; operations?: number }>
  packsSiteGuides(): Promise<SiteGuide[]>
  packsSiteGuideOff(host: string, off: boolean): void
  packsIcons(): Promise<Record<string, string>>
  packsOpenPage(id?: string, run?: boolean): void
  packsFiles(path: string): Promise<{ ok: boolean; error?: string; dev?: boolean; files?: { path: string; size: number; editable: boolean }[] }>
  packsFileGet(path: string, file: string): Promise<{ ok: boolean; error?: string; text?: string }>
  packsFileSave(path: string, file: string, text: string): Promise<{ ok: boolean; error?: string; warnings?: string[]; mapNote?: string }>
  packsFileDelete(path: string, file: string): Promise<{ ok: boolean; error?: string }>
  packsFileRename(path: string, file: string, to: string): Promise<{ ok: boolean; error?: string }>
  packsTest(path: string): Promise<{ ok: boolean; error?: string; results?: PackTestResult[] }>
  permissionsList(site?: string): Promise<{ kinds: PermissionKind[]; grants: PermissionGrant[] }>
  permissionsSet(kind: string, scope: string, how: "always" | "session" | "ask"): Promise<{ ok: boolean; error?: string }>
  onPermissionsChanged(cb: () => void): () => void
  onPacksChanged(cb: () => void): () => void
  onPackTestProgress(cb: (p: { done: number; total: number }) => void): () => void
  extList(): Promise<{ path: string; id: string; name: string; version: string; description: string; ok: boolean }[]>
  extStore(input: string): Promise<{ ok: boolean; error?: string; name?: string }>
  extStoreDismiss(id: string): void
  extBar(): Promise<{ id: string; name: string; hasAction: boolean; hidden: boolean }[]>
  extPin(id: string, hide: boolean): void
  extCtx(id: string, x: number, y: number): void
  onExtChanged(cb: () => void): () => void
  siteInfo(): Promise<{ web: boolean; host: string; secure: boolean; cookies: number; blocked: number; perms: { origin: string; perm: string; allow: boolean; what: string }[]; private: boolean } | null>
  siteClear(): void
  siteResetPerm(perm: string): void
  extAdd(): Promise<{ ok: boolean; error?: string }>
  extRemove(path: string): void
  dataExport(): Promise<{ ok: boolean; error?: string; bookmarks?: number; knowledge?: number }>
  dataImport(): Promise<{ ok: boolean; error?: string; bookmarks?: number; knowledge?: number }>
  tabMenu(id: number): void
  groupMenu(id: number): void
  onTabSearch(cb: () => void): () => void
  defaultGet(): Promise<{ http: boolean; https: boolean }>
  defaultSet(): Promise<boolean>
  afManage(): Promise<{ addresses: SavedAddress[]; cards: SavedCard[]; cardsAvailable: boolean } | null>
  afSaveAddress(a: SavedAddress): Promise<{ ok: boolean; error?: string; id?: number }>
  afSaveCard(c: { name: string; number: string; exp_month: number; exp_year: number }): Promise<{ ok: boolean; error?: string; id?: number }>
  afRemoveAddress(id: number): void
  afRemoveCard(id: number): void
  updateGet(): Promise<UpdateState | null>
  problemsGet(): Promise<{ problems: Problem[]; version: string; os: string } | null>
  problemsClear(): void
  problemsReport(note?: string): void
  problemUi(message: string, stack?: string): void
  updateCheck(): Promise<UpdateState | null>
  updateDownload(): Promise<UpdateState | null>
  updateInstall(): Promise<{ ok: boolean; error?: string; restart?: boolean; manual?: boolean; command?: string }>
  onUpdate(cb: (s: UpdateState) => void): () => void
  onPwPending(cb: (p: { host: string; username: string; update: boolean } | null) => void): () => void
  pwResolve(how: 'save' | 'never' | 'dismiss'): void
  pwStatus(): Promise<{ available: boolean }>
  pwList(q?: string): Promise<{ rows: { id: number; origin: string; username: string; at: number }[]; never: string[] }>
  pwReveal(id: number): Promise<string | null>
  pwRemove(id: number): void
  pwNeverRemove(origin: string): void
  pwClear(): void
  suggest(q: string): Promise<{ items: { url: string; title: string; kind: 'bookmark' | 'history' | 'past' }[]; inline: string }>
  overlay(on: boolean): void
  permissionsList(): Promise<{ origin: string; perm: string; allow: boolean; what: string }[]>
  permissionsRemove(origin: string, perm: string): void
  permissionsClear(): void
  clearData(o: { range: string; history: boolean; downloads: boolean; cookies: boolean; cache: boolean; permissions: boolean; passwords?: boolean }): Promise<{ ok: boolean; error?: string }>
  findStop(): void
  onFindOpen(cb: () => void): () => void
  onFindClose(cb: () => void): () => void
  onFindResult(cb: (r: { active: number; total: number }) => void): () => void
  onFocusUrl(cb: () => void): () => void
}
declare global {
  /** The changes the viewer sends when an edited Word, Excel or PowerPoint file is saved. */
  type OfficeEdits = { changes?: { find: string; replace: string }[]; cells?: { file: string; ref: string; value: string }[] }
  interface Window { sqiril: SqirilApi }
}

export type MoreState = { web: boolean; bookmarked: boolean; canReopen: boolean; bar: boolean; profiles: { name: string; label: string; current: boolean }[]; reader: boolean; blockTrackers: boolean; blocked: number }

export type ProfList = { current: string; names: string[]; default: string; ask: boolean; colors: Record<string, string> }

/** One operation of a site's guide, as the panel lists it. */
export type GuideOperation = { name: string; id: string; description: string; inputs: string[]; steps: number }
/** An operation Sqiril drafted from a task that went well, waiting for the user to add it to the guide or dismiss it. */
export type GuideProposal = { id: string; at: string; name: string; description: string; inputs: string[]; steps: string[]; doneWhen: string; askFirst: string; map: { steps: number; inputs: string[]; risky: number } | null; mapWhy: string }
export type GuideChecks = { ok?: boolean; errors: string[]; warnings: string[]; operations?: GuideOperation[] }
export type ShortcutInfo = { url: string; description: string; status: string; successes: number; fails: number; lastUsed: string }
/** What Sqiril knows about one site (a folder in site-packs/). */
export type SiteGuide = { host: string; name: string; operations: { name: string; description: string }[]; hasGuide: boolean; checked: string; tests: { passed: number; total: number } | null; fetched: number; off: boolean; problems: string[]; error: string }
export type SitePack = { path: string; enabled: boolean; ok: boolean; errors: string[]; id: string; name: string; host: string; source: string; projects?: string[]; projectSynced?: number; version: string; description: string; matches: string[]; operations: GuideOperation[]; guideChecks: { errors: string[]; warnings: string[] }; proposals: GuideProposal[]; maps: string[]; shortcuts: ShortcutInfo[]; tips: string[]; guide: string }

export type PermissionKind = { kind: string; label: string; hint: string; scope: "site" | "connector" | "all"; strict?: boolean }
export type PermissionGrant = { kind: string; scope: string; how: "always" | "session" }

export type PackTestResult = { name: string; pass: boolean; checks: { label: string; ok: boolean }[]; answer: string; guides: string[] }

export type SemanticStatus = { enabled: boolean; installed: boolean; installing: boolean; model: string; unloadMin: number; models: { id: string; name: string; mb: number; ramMb: number; langs: string; speed: string; about: string; downloaded: boolean }[]; error: string; running: boolean; phase: "" | "runtime" | "model"; pct: number; file: string; log: string[]; total: number; done: number }
export type Connector = { id: string; name: string; about: string; hosts: string[]; keyUrl: string; keyName: string; custom: boolean; connected: boolean; via: "" | "file" | "env"; status: string; checked: string; used: string; env: string }
