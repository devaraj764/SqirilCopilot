# Linear: a personal API key

Key page: https://linear.app/settings/account/security (Settings > Account > Security & access)
Looks like: starts with `lin_api_`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Under "Personal API keys" click "New API key" (it may say "Create key").
3. Label: "Sqiril Copilot". Permissions: Read for looking things up; add Write only if it must create or change issues. If it offers team access, limit it to the teams they named.
4. Click Create. The key is shown once. Tell the user to copy it, then call connect_service.

Notes: the API is GraphQL: POST /graphql with {"query": "..."}; the key is sent as-is in the Authorization header (Sqiril does that). Test: `{ viewer { id } }`. Common failures: 401 = wrong or deleted key; an error in the body "errors" = the query is wrong, not the key.
