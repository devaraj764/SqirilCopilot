# Brevo: an API key

Key page: https://app.brevo.com/settings/keys/api (SMTP & API > API Keys)
Looks like: starts with `xkeysib-`.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Click "Generate a new API key".
3. Name: "Sqiril Copilot". Use a v3 API key (not an SMTP key).
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: The key is sent in the `api-key` header (Sqiril does that). Common failure: 401 = wrong key, or an IP restriction is on (Security > Authorized IPs). If the screen differs from this, follow what you see: dashboards change.
