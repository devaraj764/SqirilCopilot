# OpenAI: an API key

Key page: https://platform.openai.com/api-keys
Looks like: starts with sk-

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in OpenAI?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Create new secret key". Name: "Sqiril Copilot". Permissions: "Restricted" with only what the checklist needs, or "Read only" if that is enough. Click "Create secret key" and copy it.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /v1/models. 401 = wrong key; 429 = billing not set up. Keys cost money when used, so say so.
