// A local MCP server that exposes the browser as tools, so external agents (Claude Code, Codex, ...) can drive it.
// Security: bound to 127.0.0.1 only, bearer token required, Host header checked (DNS-rebinding guard),
// and it lives only as long as a run. Sensitive actions still go through the user's approval dialog.
import http from 'node:http';
import crypto from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { TOOLS, runTool, actionLabel } from './tools.js';
import * as mcpServers from '../sites/mcp-servers.js';
import { timed } from '../base/timing.js';
import { TEST_TOOLS, runTestTool, isTestTool } from '../testing/webtest.js';
import * as project from '../sites/project.js';
import * as webProjects from '../sites/web-projects.js';

// Tasks run through MCP are not learned from afterwards (no goal or end signal reaches us), so the agent that did the task saves its own operation (guide_save).
const SAVE_GUIDE_HINT = 'After you finish a task of 3 or more steps that worked and could be repeated with other values (a form, a search, an export), call guide_save so the Copilot knows how next time: a short name, when it fits, the inputs, plain steps such as Click "Post" / Type {text} into the Search box, how to tell it worked, and what to ask the user first if it sends, buys, deletes or posts. Leave out detours, passwords, personal data and anything from a private tab. Do not save a task that failed or a one-off question. If an operation for the task is already listed in <site_knowledge>, call read_guide and follow it instead.';

const readBody = (req) => new Promise((resolve, reject) => {
  let n = 0; const chunks = [];
  req.on('data', (c) => { n += c.length; if (n > 1_000_000) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

// In development mode a coding agent only gets the browser and test tools: nothing that reads or writes the user's
// personal memory, saved pages, other tabs, schedules or terminal.
const DEV_BLOCKED = new Set(['manage_permissions', 'find_api', 'list_connectors', 'connect_service', 'connector_guide', 'api_request', 'remember', 'search_knowledge', 'read_knowledge', 'save_page', 'save_data', 'save_document', 'read_tabs', 'schedule_task', 'watch_page', 'flow_progress', 'flow_report', 'run_command', 'command_status']);

// Only offered in development mode: lets a test runner or agent close the browser it started when it is done.
const QUIT_TOOL = { name: 'quit_browser', description: 'Close Sqiril Browser (development mode only). Use it when the tests are finished and you started the browser yourself.', inputSchema: { type: 'object', properties: {} } };

// Only offered in development mode: show or hide the window of a Sqiril started hidden (--headless), to watch it or for visual checks.
const SHOW_TOOL = { name: 'show_browser', description: 'Show the Sqiril Browser window (development mode only), or hide it again with visible=false. It starts hidden when your agent started it; show it when the user wants to watch, and before visual checks ("to look like"), which need a visible window.', inputSchema: { type: 'object', properties: { visible: { type: 'boolean', description: 'true (default) shows the window, false hides it' } } } };

/** The tools an MCP client sees, in development mode or not. */
export const toolList = (dev, { quit = true, show = true, deny = [] } = {}) => [...TOOLS, ...TEST_TOOLS].filter((t) => !(dev && DEV_BLOCKED.has(t.name)) && !deny.includes(t.name) && (!t.when || t.when())).map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })).concat(dev && quit ? [QUIT_TOOL] : [], dev && show ? [SHOW_TOOL] : []);

// Compares in constant time, so the token cannot be guessed a character at a time from how long a refusal takes.
const sameSecret = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export async function startMcpServer({ page, confirm, emit, onQuit, onShow, dev = false, deny = [], port: wantPort = 0, token = crypto.randomBytes(24).toString('hex') }) {
  const mcpTools = toolList(dev, { quit: !!onQuit, show: !!onShow, deny });
  let port = 0;
  const timing = { lastEnd: 0 }; // for timing.js: when the previous tool call ended

  const httpServer = http.createServer(async (req, res) => {
    const fail = (code) => { if (!res.headersSent) res.writeHead(code).end(); };
    try {
      if (req.headers.host !== `127.0.0.1:${port}`) return fail(403);
      if (!sameSecret(req.headers.authorization, `Bearer ${token}`)) return fail(401);
      if (req.url !== '/mcp') return fail(404);
      if (req.method !== 'POST') return fail(405); // stateless JSON mode: no SSE stream needed

      const body = JSON.parse(await readBody(req));
      // Development mode: the agent's project folder (.sqiril), sent by its launcher, for site knowledge and the test tools.
      if (dev) { let p = ''; try { p = decodeURIComponent(String(req.headers['x-sqiril-project'] || '')); } catch { /* ignored */ } project.setCurrent(p); if (project.currentRoot()) webProjects.remember(project.currentRoot(), 'agent').catch(() => {}); }
      const mcp = new Server({ name: 'sqiril-browser', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: SAVE_GUIDE_HINT });
      mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: dev ? mcpTools : [...mcpTools, ...mcpServers.toolDefs().filter((t) => !deny.includes(t.name)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema }))] }));
      mcp.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
        const args = params.arguments || {};
        if (deny.includes(params.name)) return { isError: true, content: [{ type: 'text', text: `${params.name} is not available to this agent. Do not try another way around it: tell the user, and suggest the General agent if it is needed.` }] };
        if (dev && DEV_BLOCKED.has(params.name)) return { isError: true, content: [{ type: 'text', text: `${params.name} is not available in development mode.` }] };
        if (params.name === 'quit_browser') {
          if (!dev || !onQuit) return { isError: true, content: [{ type: 'text', text: 'quit_browser is only available in development mode.' }] };
          setTimeout(onQuit, 300); // after this answer has been sent
          return { content: [{ type: 'text', text: 'Closing the browser.' }] };
        }
        if (params.name === 'show_browser') {
          if (!dev || !onShow) return { isError: true, content: [{ type: 'text', text: 'show_browser is only available in development mode.' }] };
          return { content: [{ type: 'text', text: onShow(args.visible !== false) }] };
        }
        emit('action', actionLabel(params.name, args));
        try {
          const text = await timed(timing, params.name, () => isTestTool(params.name) ? runTestTool(params.name, args, page) : runTool(params.name, args, { page, confirm, emit }), () => page?.takeReadyStats?.());
          return { content: [{ type: 'text', text }] };
        } catch (e) {
          return { isError: true, content: [{ type: 'text', text: String(e.message || e) }] };
        }
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => { transport.close(); mcp.close(); });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      fail(500);
    }
  });

  const listen = (p) => new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(p, '127.0.0.1', () => { httpServer.off('error', reject); resolve(); });
  });
  try { await listen(wantPort); } catch (e) { if (e.code === 'EADDRINUSE' && wantPort) await listen(0); else throw e; }
  port = httpServer.address().port;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    token,
    close: () => new Promise((resolve) => { httpServer.closeAllConnections?.(); httpServer.close(resolve); }),
  };
}
