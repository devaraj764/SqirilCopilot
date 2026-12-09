# Sentry: an auth token

Key page: https://sentry.io/settings/account/api/auth-tokens/
Looks like: a long string starting with sntrys_ or sntryu_

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in Sentry?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Create New Token". Name: "Sqiril Copilot". Tick scopes from the checklist (project:read, event:read, org:read for read-only; add project:write or event:admin only if they asked for changes). Click "Create Token" and copy it.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /api/0/organizations/. 401 = wrong token type; 403 = missing scope.
