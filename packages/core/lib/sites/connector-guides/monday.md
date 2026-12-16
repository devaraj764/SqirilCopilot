# monday.com: a personal API token

Key page: https://monday.com/apps/manage/tokens
Looks like: a long JWT-like string

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in monday.com?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Open Developers > My access tokens (the key page may redirect). Click "Show" next to Personal API token and then Copy.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. GraphQL: POST /v2 with {"query": "..."}. The token is sent as-is in the Authorization header. Test: `{ me { id } }`.
