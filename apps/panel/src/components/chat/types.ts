

import type { ChatFile } from "./attachments"
export type Msg = { kind: "user" | "assistant" | "action" | "thinking" | "status" | "error" | "approval"; text: string; files?: ChatFile[]; id?: string; state?: MsgState; how?: string; task?: string }
/** A message's life in the core: queued while a task works, given to the model, answered (or answering an open question), or dropped by Stop. */
export type MsgState = "received" | "seen" | "answered" | "dropped"
export type Approval = { perm?: { kind: string; scope: string; label: string }; id: string; action: string; command: string; key: string; risky: boolean; canRemember: boolean; canAll: boolean; preview?: string; question?: boolean; secret?: boolean; multiple?: boolean; options?: string[]; decision?: string; card?: "" | "plan" | "turn" | "stuck" | "wait"; steps?: string[]; doneWhen?: string; progress?: number }
export const parseApproval = (t: string): Approval | null => { try { return JSON.parse(t) } catch { return null } }
export type Step = { kind: "thinking" | "action" | "status" | "approval"; text: string }
export type Item =
  | { type: "msg"; kind: "user" | "assistant" | "error"; text: string; files?: ChatFile[]; id?: string; state?: MsgState; how?: string; task?: string }
  | { type: "work"; steps: Step[] }
export const wrap = "min-w-0 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere]"
