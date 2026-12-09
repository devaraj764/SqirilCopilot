# Dropbox: an access token

Key page: https://www.dropbox.com/developers/apps
Looks like: starts with sl.

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in Dropbox?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Create app", choose "Scoped access" and "App folder" (or "Full Dropbox" only if they need it), name it "Sqiril Copilot". On the Permissions tab tick the scopes from the checklist and click Submit. On Settings, set "Access token expiration" to "No expiration" if offered, click "Generate" and copy the token.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: POST /2/users/get_current_account. 401 = expired token; 409 = missing scope (tick it on Permissions, then generate a NEW token).
