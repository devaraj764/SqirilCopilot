# Any other service

Goal: find out how the service authenticates, make the least-privileged key, store it.

1. Find the API docs (search "<service> API authentication", or look for "Developers" / "API" in the site footer). Note: the API host (like api.example.com), and how a key is sent:
   - `Authorization: Bearer <key>` -> auth "bearer"
   - a custom header such as `X-API-Key: <key>` -> auth "header" (+ the header name)
   - HTTP basic auth (key as the username, or user:password) -> auth "basic"
   - `?api_key=<key>` in the address -> auth "query" (+ the parameter name)
   OAuth only (no plain key, needs a redirect and a client secret)? Say so: that needs more than this can do; suggest a personal access token if the service has one.
2. Find where keys are made (usually Settings > API / Developers / Integrations). If asked to sign in, stop and ask the user to sign in.
3. Create a key named "Sqiril Copilot" with the fewest permissions that fit; read-only unless they need writes. Prefer a key with an expiry.
4. The key is usually shown once. Tell the user to copy it, then call connect_service with the id, name, host and auth.
5. Find one harmless read endpoint in the docs (like /me or /account) and try it with api_request GET to confirm.

Never guess the host: take it from the docs. Never put a key in a message.
