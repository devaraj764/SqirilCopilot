# GitLab: a personal access token

Key page: https://gitlab.com/-/user_settings/personal_access_tokens
Looks like: starts with `glpat-`

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in GitLab?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Add new token". Name: "Sqiril Copilot". Expiration: 90 days unless they say otherwise.
3. Scopes: `read_api` for looking things up; `api` only if it must change things; `read_repository` for code.
4. Click "Create personal access token". The token appears at the top of the page: click the copy icon.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Sent in the PRIVATE-TOKEN header. Test: GET /api/v4/user. Self-hosted GitLab has a different host: use a custom connector for it. 401 = wrong or expired.
