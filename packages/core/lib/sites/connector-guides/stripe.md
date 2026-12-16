# Stripe: a restricted key

Key page: https://dashboard.stripe.com/apikeys
Looks like: `rk_test_...` or `rk_live_...` (restricted). Avoid `sk_live_...` (full secret key).

1. Open the key page. If asked to sign in, stop and ask the user to sign in.
2. Money is at stake: ask with ask_user whether to start in test mode (recommended: switch the dashboard to Test mode / sandbox first, the key will start rk_test_) or live.
3. Click "Create restricted key". Name: "Sqiril Copilot".
4. Permissions: leave everything None, then set only the resources the task needs. Read for looking things up (Customers, Charges, Balance, Invoices...). Give Write only for a specific thing the user asked for.
5. Click Create key. The full key is shown once. Tell the user to copy it, then call connect_service.

Test: GET /v1/balance (needs the Balance read permission; if the key lacks it the test shows a 403 even though the key is fine: say so, and try a resource it does have). Always confirm any POST/DELETE with the user: they change real money or customers.
