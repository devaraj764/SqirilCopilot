# Connector guides

One markdown file per connector (named after its id in `connectors.js`), plus `custom.md` for any other API. The Copilot reads the
guide when the user presses Connect, or by calling the `connector_guide` tool. They tell it where the key is made, which
permissions to pick, what the key looks like and how to read common errors.

To add a service: add it to CATALOG in `connectors.js` and add `<id>.md` here. Keep the steps short and say "if the screen
differs from this, follow what you see": the dashboards change. Never put a real key in a guide.
