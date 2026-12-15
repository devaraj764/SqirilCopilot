# DigitalOcean: a personal access token

Key page: https://cloud.digitalocean.com/account/api/tokens (API > Tokens)
Looks like: starts with `dop_v1_`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Click "Generate New Token".
3. Name: "Sqiril Copilot". Scopes: choose read-only (or custom read-only scopes) to start; add write only if it must change things.
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: Sent as a bearer key. Common failure: 401 = wrong or expired; 403 = the scope does not cover that call. If the screen differs from this, follow what you see: dashboards change.
