#!/usr/bin/env node
'use strict';

// The stdio MCP server of the chime: one process for each chat. It answers the MCP JSON-RPC messages (newline-
// delimited JSON on stdin and stdout) and sends each tool call to the one daemon. It logs to stderr only.

const readline = require('readline');
const { fromEnvironment } = require('./lib/settings');
const { send } = require('./lib/ipc');

const VERSION = '0.1.0';
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS =
  'chime tells the user, with a chime, a desktop notification and a voice, that a chat waits for them. When a turn ' +
  'ends with a question, an approval link, or a decision only the user can make, call notify_waiting { title } as ' +
  "the last tool call. title is the chat name in 2 to 6 plain words, for example 'Auth service deploy'. The call " +
  'returns at once. One daemon serves all chats: it queues the notices, waits until the user is at the computer and ' +
  "the chime is not paused, then plays a chime and speaks '<title> waiting', one notice at a time. Do not call it " +
  'for a turn that ends with finished work and no question. Call pause_chime or resume_chime only when the user asks.';

const TITLE_DESCRIPTION =
  "Required. The name of this chat, 2 to 6 words, for example 'Auth service deploy'. Use the chat title if you know " +
  "it; else a short name of the task. The daemon speaks '<title> waiting'. Plain words only: no issue numbers, " +
  'paths or symbols, because a voice reads them aloud. At most 80 characters.';

const TOOLS = [
  {
    name: 'notify_waiting',
    description:
      'Tell the user that this chat waits for them. Call it as the LAST tool call of a turn that ends with a question, ' +
      'an approval link or a decision only the user can make. It returns at once: the shared chime daemon queues the ' +
      'notice, waits until notices are not paused and the user is at the computer (keyboard or mouse input after ' +
      'time away), then shows a desktop notification, plays a chime and speaks \'<title> waiting\'. Notices from all ' +
      'chats play one at a time, in order. A second notice with the same title, before the first plays, keeps the ' +
      'first place. Returns { ok, result: queued | already_queued, position, afk, paused } or { ok: false, error }.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', description: TITLE_DESCRIPTION } },
      required: ['title'],
    },
    request: (args) => ({ op: 'notify', title: args.title }),
  },
  {
    name: 'clear_waiting',
    description:
      'Remove the notice of this chat from the queue when it has not played yet, for example when the user already ' +
      'answered from a phone. Returns { ok, result: cleared | not_queued }.',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string', description: 'Required. The same title that notify_waiting used.' } },
      required: ['title'],
    },
    request: (args) => ({ op: 'clear', title: args.title }),
  },
  {
    name: 'pause_chime',
    description:
      'Pause the chime for all chats, for example in a meeting. Only call it when the user asks. Notices keep ' +
      'queueing and play in order on resume. Returns the status.',
    inputSchema: {
      type: 'object',
      properties: {
        minutes: {
          type: 'integer',
          minimum: 1,
          maximum: 1440,
          description: 'Optional. Minutes until the chime resumes by itself, 1 to 1440. Leave out to pause until resume_chime.',
        },
      },
    },
    request: (args) => (typeof args.minutes === 'number' ? { op: 'pause', minutes: args.minutes } : { op: 'pause' }),
  },
  {
    name: 'resume_chime',
    description:
      'Resume the chime. Only call it when the user asks. The queued notices play in order when the user is at ' +
      'the computer. Returns the status.',
    inputSchema: { type: 'object', properties: {} },
    request: () => ({ op: 'resume' }),
  },
  {
    name: 'chime_status',
    description:
      'Show the chime daemon state: daemon_pid, idle_seconds (time since the last input), afk, paused, resume_at, ' +
      'queue (titles in play order), playing, idle_source, speech and notification. Starts the daemon when it does ' +
      'not run.',
    inputSchema: { type: 'object', properties: {} },
    request: () => ({ op: 'status' }),
  },
];

const settings = fromEnvironment();

function write(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function reply(id, result) {
  write({ jsonrpc: '2.0', id, result });
}

function fail(id, code, message) {
  write({ jsonrpc: '2.0', id, error: { code, message } });
}

async function callTool(id, params) {
  const tool = TOOLS.find((t) => t.name === (params && params.name));
  if (!tool) {
    fail(id, -32602, `Unknown tool: ${params && params.name}`);
    return;
  }
  const args = (params && typeof params.arguments === 'object' && params.arguments) || {};
  let answer;
  try {
    answer = await send(settings, tool.request(args));
  } catch (e) {
    answer = { ok: false, error: `client_failed: ${e.message}` };
  }
  reply(id, { content: [{ type: 'text', text: JSON.stringify(answer) }], isError: answer.ok !== true });
}

async function onMessage(message) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return;
  const { id, method, params } = message;
  const isRequest = id !== undefined && id !== null;

  switch (method) {
    case 'initialize': {
      const asked = params && params.protocolVersion;
      reply(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'chime', version: VERSION },
        instructions: INSTRUCTIONS,
      });
      return;
    }
    case 'ping':
      if (isRequest) reply(id, {});
      return;
    case 'tools/list':
      reply(id, {
        tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      });
      return;
    case 'tools/call':
      await callTool(id, params);
      return;
    default:
      // Notifications (no id) such as notifications/initialized need no answer.
      if (isRequest) fail(id, -32601, `Method not found: ${method}`);
  }
}

const input = readline.createInterface({ input: process.stdin });
input.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    fail(null, -32700, 'Parse error');
    return;
  }
  const messages = Array.isArray(message) ? message : [message];
  for (const m of messages) {
    onMessage(m).catch((e) => process.stderr.write(`chime mcp: ${e.stack || e}\n`));
  }
});
input.on('close', () => process.exit(0));
