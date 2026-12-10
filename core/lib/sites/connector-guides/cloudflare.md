# Cloudflare: an API token (not the Global API Key)

Key page: https://dash.cloudflare.com/profile/api-tokens
Looks like: a 40-character string

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in Cloudflare?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Create Token", then pick a template (e.g. "Edit zone DNS") or "Create Custom Token".
3. Permissions: only what the checklist needs, as Read unless it must change things. Zone resources: the one zone they named, not all zones.
4. Click "Continue to summary" then "Create Token" and copy it. Never use the Global API Key.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /client/v4/user/tokens/verify. 401/403 = wrong token or missing permission (edit the token).
