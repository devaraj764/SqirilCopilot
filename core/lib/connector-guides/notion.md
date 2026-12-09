# Notion: an internal integration secret

Key page: https://www.notion.so/profile/integrations
Looks like: starts with `ntn_` (older ones `secret_`).

1. Open the key page. If asked to sign in, stop and ask the user to sign in. They need to be an owner of the workspace to create an integration.
2. "New integration". Name: "Sqiril Copilot". Type: Internal. Pick the workspace. Save.
3. Capabilities: tick only what the task needs. Read content for reading; Update content and Insert content for writing. Leave user information off unless needed.
4. Open the "Configuration" tab, find "Internal Integration Secret", click Show / Copy. Tell the user to copy it, then call connect_service.
5. IMPORTANT: an integration sees nothing until pages are shared with it. Tell the user: open the page or database in Notion, click the ... menu > "Connections" > add "Sqiril Copilot". Sharing a parent page shares everything under it.

Test: GET /v1/users/me. Common failures: 401 = wrong secret; 404 "object_not_found" on a page = it has not been shared with the integration; 403 = the capability is not ticked.
