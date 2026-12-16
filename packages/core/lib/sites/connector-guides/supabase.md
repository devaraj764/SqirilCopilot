# Supabase: a personal access token

Key page: https://supabase.com/dashboard/account/tokens (Account > Access Tokens)
Looks like: starts with `sbp_`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Click "Generate new token".
3. Name: "Sqiril Copilot". Give it a short expiry if offered.
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: This is the management API (projects and settings); database access uses a project's own keys. Sent as a bearer key. Common failure: 401 = wrong or expired token. If the screen differs from this, follow what you see: dashboards change.
