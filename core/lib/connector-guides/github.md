# GitHub: a classic personal access token

Key page: https://github.com/settings/tokens/new (Settings > Developer settings > Personal access tokens > Tokens (classic) > Generate new token (classic))
Looks like: `ghp_` followed by a long string. Use a CLASSIC token, not a fine-grained one: it works across all the user's repos and organizations without picking repos one by one.

Step 0, before opening anything: call ask_user as a CHECKLIST (multiple choice, several can be ticked) with "What do you want Sqiril to do on GitHub?". Options, each with the scope it needs:
   - Read and change code, repos, issues and pull requests  -> `repo`
   - Run or edit GitHub Actions workflow files  -> `workflow`
   - Read organization and team info  -> `read:org`
   - Read notifications  -> `notifications`
   - Create and edit gists  -> `gist`
   - Read my profile and email  -> `read:user`, `user:email`
   - Manage projects (boards)  -> `project`
   - Only read public things  -> no scope at all
Tick only what they chose; never add a scope they did not pick. If they pick nothing, use `read:user`.

1. Open the key page in a new tab. If you see a sign-in form (or a password / sudo confirmation), stop and ask the user to do it with ask_user and show_tab=true so the tab comes to the front, then carry on from a fresh snapshot. Never type their password.
2. Note: type "Sqiril Copilot".
3. Expiration: pick 90 days (ask_user if they want another; "No expiration" only if they say so).
4. Select scopes: tick exactly the checkboxes that match their checklist answers (ticking a parent such as `repo` ticks its children; that is expected). Check the snapshot to confirm each is ticked.
5. Scroll to the bottom and CLICK the green "Generate token" button yourself. Take a snapshot to confirm: the next page shows a green box with the token (starts `ghp_`) and a copy icon. If the page did not change, look for a validation error (missing note) and fix it, then click again.
6. The token is shown only once. Bring the tab to the front (ask_user with show_tab=true, e.g. "Token is ready: copy it with the copy icon, then tell me when you have"), then call connect_service straight away so the private box opens for them to paste it. Do not read the token out or repeat it.

Test: GET /user. Common failures: 401 = copied wrong, expired or revoked; 403 / 404 on a repo or org = the scope is missing (edit the token's scopes at https://github.com/settings/tokens, no new key needed); an organization with SAML single sign-on needs the user to click "Configure SSO" > Authorize next to the token.
