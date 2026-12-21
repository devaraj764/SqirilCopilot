# Release notes

The text the Sqiril site's Updates page shows for a release. Before you push a version tag, add `docs/releases/<version>.json`, for example
`docs/releases/0.1.0-beta.5.json`:

```json
{
  "summary": "One sentence on what this release is about.",
  "groups": [
    { "t": "New", "items": ["What you can do now, in plain words."] },
    { "t": "Fixed", "items": ["What used to go wrong and does not."] }
  ]
}
```

When the release is public, the workflow sends this file to the site (`scripts/release-notes.mjs`). Limits: a summary of at most 400 characters,
6 groups, 12 items in a group, 500 characters in an item. `` `like this` `` becomes code. Without a file the release is still listed, with only its
version and date, so add the file in the same commit as the version bump. To correct the text later, change the file and run the workflow by hand
for that tag, or ask for the row to be updated on the site.
