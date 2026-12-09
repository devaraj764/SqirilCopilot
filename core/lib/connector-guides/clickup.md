# ClickUp: a personal API token

Key page: https://app.clickup.com/settings/apps
Looks like: starts with `pk_`

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in ClickUp?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Under "API Token" click "Generate" (or "Regenerate" if one exists; that would break other users of the old token, so ask first), then "Copy".
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /api/v2/user. The token is sent as-is in the Authorization header (Sqiril does that). 401 = wrong token.
