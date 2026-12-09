# Intercom: an access token

Key page: https://app.intercom.com/a/apps/_/developer-hub
Looks like: a long string

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in Intercom?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Open the app (or create one named "Sqiril Copilot"), go to Configure > Authentication, and copy the access token. Tick only the permissions from the checklist under Configure > Authentication > Edit.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /me. 401 = the app lacks that permission; the token is region specific (US).
