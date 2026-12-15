# Netlify: a personal access token

Key page: https://app.netlify.com/user/applications (User settings > Applications > Personal access tokens)
Looks like: a long string of letters, digits and dashes.

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Under "Personal access tokens" click "New access token".
3. Name: "Sqiril Copilot". Choose an expiry that suits them.
4. Create it. The key is usually shown once. Tell the user to copy it, then call connect_service.

Notes: Sent as a bearer key. Common failure: 401 = wrong or expired token. If the screen differs from this, follow what you see: dashboards change.
