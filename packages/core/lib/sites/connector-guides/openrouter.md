# OpenRouter: an API key

Key page: https://openrouter.ai/keys (Keys)
Looks like: starts with `sk-or-v1-`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Click "Create Key".
3. Name: "Sqiril Copilot". Set a credit limit if offered, so a mistake cannot spend much.
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: Sent as a bearer key. Common failure: 401 = wrong or deleted key; 402 = no credits. If the screen differs from this, follow what you see: dashboards change.
