# HubSpot: a private app access token

Key page: https://app.hubspot.com/l/private-apps
Looks like: starts with `pat-`

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do in HubSpot?" and give the matching access options below. Pick only what they tick; read-only if that is enough.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Create a private app". Name: "Sqiril Copilot".
3. Open the Scopes tab and tick only what the checklist needs: contacts -> `crm.objects.contacts.read` (and `.write` to change), companies -> `crm.objects.companies.read`, deals -> `crm.objects.deals.read`.
4. Click "Create app", confirm, then "Show token" and click Copy.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The key is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /crm/v3/objects/contacts?limit=1. 401 = wrong token; 403 MISSING_SCOPES = edit the app's scopes (no new token needed). Needs a Super Admin.
