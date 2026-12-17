// The kinds of standing permission and how each is scoped. The one place they are defined: permissions.js, settings.js (which
// cannot import permissions.js, as that imports settings.js) and the manage_permissions tool all read this table.
//   scope: 'site' (a host), 'connector' (a connected service id) or 'all' (everywhere, written '*')
//   strict: never granted, never saved, always asked (spending money)
export const KINDS = {
  spend: { label: 'Spend money', hint: 'Pay, buy, subscribe, donate. Always asks, every time.', scope: 'site', strict: true },
  send: { label: 'Send something', hint: 'Send a message, email or transfer', scope: 'site' },
  post: { label: 'Post publicly', hint: 'Post, publish or tweet', scope: 'site' },
  delete: { label: 'Delete or cancel', hint: 'Delete, close an account, cancel a plan', scope: 'site' },
  upload: { label: 'Attach your files', hint: 'Attach a file from My files to a page', scope: 'site' },
  map: { label: 'Run saved site maps', hint: 'Run a saved map of a whole task on the site. Anything that pays, sends, posts or deletes still asks.', scope: 'site' },
  confirm: { label: 'Other actions it asks about', hint: 'Anything else the Copilot asks you to approve while working on the site', scope: 'site' },
  'api-read': { label: 'Read from a connected service', hint: 'Read data through the service\'s API after reading web pages', scope: 'connector' },
  'api-write': { label: 'Change data in a connected service', hint: 'POST, PUT, PATCH or DELETE through the API', scope: 'connector' },
  mcp: { label: 'Use another MCP server', hint: 'Call a tool of an MCP server you added in Settings', scope: 'connector' },
  lookup: { label: 'Look up a site\'s public API', hint: 'A few plain requests to a site and its docs', scope: 'all' },
  watch: { label: 'Watch pages', hint: 'Set up a background page watcher', scope: 'all' },
  reminder: { label: 'Set reminders', hint: 'Schedule a reminder', scope: 'all' },
};
