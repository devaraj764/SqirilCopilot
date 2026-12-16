# Render: an API key

Key page: https://dashboard.render.com/u/settings (Account Settings > API Keys)
Looks like: starts with `rnd_`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Scroll to "API Keys" and click "Create API Key".
3. Name: "Sqiril Copilot". The key acts as the user, with their access.
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: Sent as a bearer key. Common failure: 401 = wrong or revoked key. If the screen differs from this, follow what you see: dashboards change.
