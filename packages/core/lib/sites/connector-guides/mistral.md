# Mistral: an API key

Key page: https://console.mistral.ai/api-keys (Console > API Keys)
Looks like: a long random string (32 characters or more).

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Click "Create new key".
3. Name: "Sqiril Copilot". Leave the expiry empty or choose one.
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: Sent as a bearer key. Common failure: 401 = wrong key; 429 = rate limited. If the screen differs from this, follow what you see: dashboards change.
