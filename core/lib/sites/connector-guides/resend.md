# Resend: an API key

Key page: https://resend.com/api-keys (API Keys)
Looks like: starts with `re_`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Click "Create API Key".
3. Name: "Sqiril Copilot". Permission: "Sending access" is enough to send mail; choose "Full access" only to manage domains (the connection test lists domains, so it needs Full access, or ignore a "restricted key" test failure).
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: Sent as a bearer key. Common failure: 401 = wrong or deleted key; 403 = the key is sending-only. If the screen differs from this, follow what you see: dashboards change.
