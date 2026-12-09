# SendGrid: an API key

Key page: https://app.sendgrid.com/settings/api_keys (Settings > API Keys)
Looks like: starts with `SG.`

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. "Create API Key". Name: "Sqiril Copilot".
3. Choose "Restricted Access" (not Full Access). For sending email, open "Mail Send" and set it to full access (it is the only permission needed). Add "Account Details: Read" if you want the key tested (the test calls /v3/user/account); otherwise the test will show 403 even though the key is fine.
4. Click "Create & View". The key is shown once. Tell the user to copy it, then call connect_service.

Notes: sending only works from a verified sender or domain (Settings > Sender Authentication). Sending email is outward-facing: always confirm_with_user with the recipient and subject before a POST to /v3/mail/send.
