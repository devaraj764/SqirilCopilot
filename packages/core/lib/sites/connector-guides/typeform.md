# Typeform: a personal access token

Key page: https://admin.typeform.com/user/tokens
Looks like: starts with tfp_

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in Typeform?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Generate a new token". Name: "Sqiril Copilot". Tick scopes from the checklist (forms:read, responses:read for read-only; forms:write only if they asked for changes). Click "Generate token" and copy it.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /me. 403 = missing scope.
