# Airtable: a personal access token

Key page: https://airtable.com/create/tokens
Looks like: starts with `pat` followed by a dot and a long string.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. "Create new token". Name: "Sqiril Copilot".
3. Scopes (add only what is needed): data.records:read to read rows; data.records:write to add or change rows; schema.bases:read to list bases and tables (also needed for /v0/meta/whoami style lookups).
4. Access: "Add a base" and choose just the bases the task uses (or a workspace if they say so).
5. Click "Create token". It is shown once. Tell the user to copy it, then call connect_service.

Test: GET /v0/meta/whoami. Common failures: 401 = wrong token; 403 / NOT_AUTHORIZED = the base or the scope was not added (edit the token, no new key needed); 404 on a base = base id typo (starts `app`).
