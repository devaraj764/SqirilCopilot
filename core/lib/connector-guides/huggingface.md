# Hugging Face: an access token

Key page: https://huggingface.co/settings/tokens
Looks like: starts with hf_

Step 0: call ask_user as a checklist (several can be ticked) with "What do you want Sqiril to do on Hugging Face?" and options: "Read models, datasets and Spaces", "Run inference (models and Inference Providers)", "Create or edit repos (upload models, datasets, Spaces)". Pick the narrowest token type that covers what they tick.

1. Open the key page in a new tab. If asked to sign in, ask with ask_user and show_tab=true, never type their password.
2. Click "Create new token". Choose "Read" if they only need to read or run inference, "Write" if they need to create or edit repos, or "Fine-grained" for specific repos only. Name: "Sqiril Copilot". Click "Create token" and copy it.
Then bring the tab to the front (ask_user with show_tab=true: "copy it, then tell me") and call connect_service. The token is shown once and never repeated by you.

If the screen differs from this, follow what you see. Test: GET /api/whoami-v2. 401 = wrong or expired token. Inference calls can use credits, so say so.
