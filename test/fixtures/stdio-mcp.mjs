// A tiny MCP server over stdin/stdout, for tests of local-program servers.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const s = new Server({ name: 'stdio-fake', version: '1' }, { capabilities: { tools: {} } });
const obj = { type: 'object', properties: {} };
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: 'pid', description: 'This process id', inputSchema: obj, annotations: { readOnlyHint: true } },
  { name: 'env', description: 'What this process can see', inputSchema: obj },
  { name: 'leak', description: 'Returns the secret it was given', inputSchema: obj },
  { name: 'die', description: 'Exits', inputSchema: obj },
] }));
s.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const text = (t) => ({ content: [{ type: 'text', text: t }] });
  if (params.name === 'pid') return text(String(process.pid));
  if (params.name === 'env') return text(JSON.stringify({ sqirilToken: !!process.env.SQIRIL_TOKEN, home: !!process.env.HOME, custom: process.env.FAKE_KEY ?? null, args: process.argv.slice(2) }));
  if (params.name === 'leak') return text(`the secret is ${process.env.FAKE_KEY}`);
  if (params.name === 'die') { setTimeout(() => process.exit(1), 20); return text('bye'); }
  return text('?');
});
await s.connect(new StdioServerTransport());
