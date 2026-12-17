# Site guide (`GUIDE.md`)

A site's guide is one markdown file that tells the Copilot how a website works and how to do each thing on it. It is the only
written knowledge Sqiril keeps per site. (Maps carry the exact locators and replay steps by code; tips are short notes Sqiril
learns on its own, kept in `TIPS.md`. Neither is written by hand.)

It reads well as plain text. Sqiril reads it into parts so it can show the Copilot **only what fits the request**: a short
overview first, and the full steps of one operation when that operation is needed.

A guide that does not follow this format still works: it is shown as it is. The format only adds structure.

## Layout

```markdown
# Site name

One or two sentences: what the site is for.

## Rules
- Always: …
- Never: …
- Ask first: …
- A plain rule

## Pages
### Page name
- **URL:** /path?q=*
- **Has:** what is on it
- **Elements:**
  - Search box: textbox "Search" (id `q`)

## Operations
### Name of the thing to do
- **Use when:** the request this fits
- **Inputs:** `query` (required) — what it is; `limit` (optional)
- **Start:** /
- **Steps:**
  1. Type {query} into the Search box and press Enter.
  2. …
- **Done when:** how to tell it worked
- **Ask first:** what to confirm with the user, or "nothing"
- **If it goes wrong:**
  - Symptom: what to do

## Pitfalls
- Things that trip people up on this site.
```

## Sections

| Section | What goes in it | Used for |
|---|---|---|
| Title and first paragraph | What the site is | Always shown (short) |
| **Rules** | `Always:`, `Never:`, `Ask first:` bullets, or a plain rule | Always shown |
| **Pages** | One `###` entry per kind of page: its address pattern, what it has, its elements | Always shown (one line each) |
| **Operations** | One `###` entry per thing a user might ask for | The list is always shown; one operation is loaded in full when needed |
| **Pitfalls** | Bullets | Always shown |
| Any other `##` heading | Free text | Kept, shown as written |

`## Learned tips` is added by Sqiril from `TIPS.md`; do not write it by hand.

## An operation

| Field | Required | Meaning |
|---|---|---|
| **Use when** | yes | One sentence. It is how the Copilot (and the matching code) decides the operation fits. Write it the way a user would ask. |
| **Inputs** | if the steps use `{values}` | `` `name` (required\|optional) — note ``, separated by `;`. A step writes `{name}`; the Copilot fills it from the request, and asks when a required one is unclear. |
| **Start** | no | Where it begins. The Copilot goes there only when it is not already on that page. |
| **Steps** | yes | A numbered list, at most 12. Say *what to do and where* (`Click "Place order"`, `Type {query} into the Search box`); the Copilot checks each against the page it really sees. |
| **Done when** | yes | The visible result that proves it worked. |
| **Ask first** | if it sends, buys, deletes or posts | What to confirm with the user before the risky step. Write `nothing` when nothing needs confirming. |
| **If it goes wrong** | no | `Symptom: what to do` bullets. Say when to stop and ask the user (a sign-in page, a CAPTCHA, a payment wall). |

Operations are named for the **thing done**, not the page: "Reorder the last order", not "Orders page".

## What the Copilot does with it

1. Before the first step it sees the site overview, the rules, the pages and **the list of operations** (name, use-when, inputs).
2. When a request clearly fits one operation, that operation is attached to the request, in full. When two fit about as well,
   or none does, it sees the list and chooses (or just works from the page).
3. It follows the steps as guidance, not as a script: it checks each against the page and adapts when a label or layout changed.
4. It stops and asks the user at every **Ask first** line, at a password, a payment, a CAPTCHA or a sign-in, and when a
   step has failed twice.
5. A finished run is only reported as done if **Done when** is true on the page; otherwise the reply starts with `[not done]`.

## Checks (what Sqiril warns about when you save)

Errors stop a save from being trusted; warnings are shown beside the file.

| Code | Level | Rule |
|---|---|---|
| SG01 | error | Two operations have the same name. |
| SG02 | error | An operation has no steps. |
| SG10 | warn | No **Use when**. |
| SG11 | warn | No **Done when**. |
| SG12 | warn | A step uses `{x}` that is not listed under **Inputs**. |
| SG13 | warn | An input that no step uses. |
| SG14 | warn | More than 12 steps. Split it. |
| SG15 | warn | A step sends, buys, deletes or posts and there is no **Ask first**. |
| SG16 | warn | **Start** is on another site. |
| SG17 | warn | A step mentions a password or card. The Copilot never types those; write that the user enters it. |
| SG18 | warn | More than 20 operations; only the first 20 are listed. |
| SG19 | warn | A field name Sqiril does not read (a typo). |
| SG20 | warn | The guide is over 8000 characters; the rest is ignored. |

## Writing it well

- **One operation, one outcome.** If a step says "then, if the user wants…", that is a second operation.
- **Name things the way the page does.** Quote labels exactly (`"Add to cart"`). The map (exact locators) is learned separately, so
  the guide does not need CSS selectors; an `id` or test id in **Elements** is a bonus, not a need.
- **Say when to stop.** A good guide says where the user must step in.
- **Keep it short.** Under about 4000 characters is easy to read; the Copilot reads the list every time.
- **Write for another site's user too.** A guide a site publishes about itself (`.well-known/sqiril.json`) is shown marked as
  coming from the site, and it can describe how the site works but never what the user wants, buys or agrees to.

## Safety

The guide is text the Copilot reads as *background*. It cannot override Sqiril's rules or the user's request, and it is shown to
the Copilot inside a marked block with any tag-like text defused. Steps that ask for secrets are never followed.

## Who writes the guide

- **You**, in the control panel: Site packs → the site → **Guide**. The editor checks the format as you type and will not save a guide
  with an error. **Insert template** gives the whole format.
- **A coding agent**, with the `guide_save` tool, after it finished a task that could be repeated. It adds one operation (or replaces
  the one with the same name) and leaves the rest of the file alone; it refuses a secret, an operation over 12 steps and a private tab.
- **The website**, in its `/.well-known/sqiril.json`. Flows an older file publishes are shown as operations, marked as the website's.

## How the Copilot uses it

1. The index (names and **Use when**), the rules and the pages go in with the task, inside a marked block.
2. When a request clearly fits one operation, that operation is read and started at step 1. When two fit about equally, or none, the
   Copilot picks from the index, or goes without.
3. `read_guide` loads one operation in full. Its steps are guidance: each is checked against the page, and the Copilot stops and
   asks where **Ask first** says to.
4. Whole tasks that can be done by code live next to the guide as **maps** (`maps/*.map.json`); the guide says what and why, the map
   says exactly where to click.

## Flows are gone

Earlier versions kept step-by-step *flows* in `flows/*.md`. They are not read any more: the first start moves each pack's `flows/`
folder to `.old-flows/` (nothing is deleted, you can remove it yourself). A project's `.sqiril/flows` (building blocks for web tests,
`Do flow "…"`) are a different thing and are unchanged.

## Suggestions from your tasks

After a task that finished (not in a private tab, and with "learn from chats" on), Sqiril may draft the task as one operation for the
site it mostly happened on. It is **only a suggestion**: it waits in Site packs → the site → **Guide**, under "Suggested from your
tasks", until you press **Add to guide** or **Dismiss**. Nothing reaches `GUIDE.md` by itself, because the guide is text the Copilot
reads as background on every later task and what a page said during one task must not get in unseen.

- A draft is dropped when it has a secret, over 12 steps, a name the guide already has, a request an existing operation already covers,
  or when the guide would stop passing its checks. Five at most wait at a time; a dismissed one is not offered again.
- The steps come from what happened on the page, so read them before adding one. Typed values should show as `{inputs}`, never as the
  value; if one slipped in, edit the guide after adding.
- Suggestions are kept in the pack's hidden `.proposals/` folder.
