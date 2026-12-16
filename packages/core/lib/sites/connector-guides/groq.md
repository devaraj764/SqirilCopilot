# Groq: an API key

Key page: https://console.groq.com/keys (Console > API Keys)
Looks like: starts with `gsk_`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Click "Create API Key".
3. Name: "Sqiril Copilot". Choose an expiry that suits them.
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: Sent as a bearer key. Common failure: 401 = wrong or revoked key; 429 = rate limited. If the screen differs from this, follow what you see: dashboards change.
