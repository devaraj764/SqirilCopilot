# Todoist: an API token

Key page: https://app.todoist.com/app/settings/integrations/developer
Looks like: a 40-character hex string

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in Todoist?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Open the Developer tab. Under "API token" click Copy (or reveal it first).
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /api/v1/projects. 401/403 = wrong token. It gives full access to the account.
