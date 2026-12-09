# Slack: a bot token

Key page: https://api.slack.com/apps
Looks like: `xoxb-` followed by numbers and letters (the "Bot User OAuth Token").

1. Open the key page. If asked to sign in, stop and ask the user to sign in to the right workspace.
2. "Create New App" > "From scratch". App name: "Sqiril Copilot". Pick their workspace. (If their workspace only allows approved apps, an admin must approve it.)
3. In the left menu open "OAuth & Permissions". Under "Scopes" > "Bot Token Scopes" add only what the task needs:
   - post messages: chat:write (add chat:write.public to post in channels the bot has not joined)
   - read channel lists: channels:read
   - read channel messages: channels:history (private channels: groups:history, groups:read)
   - look up people: users:read
4. Scroll up and click "Install to Workspace", then "Allow".
5. Copy "Bot User OAuth Token" (the xoxb- one, not a user token). It can be shown again later on this page. Tell the user to copy it, then call connect_service.
6. To post or read in a channel, the bot must be a member: in Slack type `/invite @Sqiril Copilot` in that channel.

Test: POST /api/auth.test (Slack answers 200 even for errors; the body says "ok": false). Common failures: invalid_auth = wrong token or revoked; not_in_channel = invite the bot; missing_scope = add the scope, then "Reinstall to Workspace" (the token stays the same).
