# Figma: a personal access token

Key page: https://www.figma.com/settings
Looks like: starts with `figd_`

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in Figma?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Open the Security tab, scroll to "Personal access tokens" and click "Generate new token".
3. Name: "Sqiril Copilot". Tick the scopes from the checklist: `file_content:read`, `file_metadata:read`, `file_comments:read` (add `file_comments:write` only to comment). Click "Generate token", then copy.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Sent in the X-Figma-Token header. Test: GET /v1/me. 403 = missing scope or no access to that file.
