/**
 * The Model Context Protocol over JSON-RPC 2.0, as much of it as a server that
 * only offers tools needs: initialize, ping, tools/list and tools/call.
 */
import { ApiError, type Client } from './api.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type Tool = {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  /** Receives the arguments as sent; rejects with `ArgumentError` when they are wrong. */
  run(args: Record<string, unknown>, client: Client): Promise<unknown>;
};

export class ArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArgumentError';
  }
}

export const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

export const INSTRUCTIONS =
  'Read-only access to the data of a Cairn instance: queries, their stored results, charts, dashboards and the lineage between them. Without an API token only what an anonymous visitor can read is visible; with one, what the account that owns the token can read. Items outside that answer "not found". Nothing here runs SQL or changes anything.';

type Request = {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
};

const ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
};

function failure(id: unknown, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export type Server = {
  name: string;
  version: string;
  tools: Tool[];
  client: Client;
};

/** The answer to one raw line, or null when none is due (a notification). */
export async function handleLine(
  line: string,
  server: Server,
): Promise<object | null> {
  let message: Request;
  try {
    message = JSON.parse(line);
  } catch {
    return failure(null, ERROR.parse, 'Not valid JSON');
  }
  if (
    !message ||
    typeof message !== 'object' ||
    Array.isArray(message) ||
    message.jsonrpc !== '2.0' ||
    typeof message.method !== 'string'
  ) {
    return failure(
      (message as Request | null)?.id,
      ERROR.invalidRequest,
      'Not a JSON-RPC 2.0 request',
    );
  }
  const { id, method } = message;
  const notification = id === undefined;
  const params = (message.params ?? {}) as Record<string, unknown>;

  if (method.startsWith('notifications/')) return null;

  const respond = (result: unknown) =>
    notification ? null : { jsonrpc: '2.0', id, result };

  switch (method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return respond({
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: server.name, version: server.version },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return respond({});
    case 'tools/list':
      return respond({
        tools: server.tools.map(({ name, description, inputSchema }) => ({
          name,
          description,
          inputSchema,
          annotations: { readOnlyHint: true, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const tool = server.tools.find((entry) => entry.name === params.name);
      if (!tool) {
        return notification
          ? null
          : failure(id, ERROR.invalidParams, `Unknown tool "${String(params.name)}"`);
      }
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      try {
        const value = await tool.run(args, server.client);
        return respond({
          content: [{ type: 'text', text: render(value) }],
          isError: false,
        });
      } catch (error) {
        // A failing tool is a result the model can read and act on, not a
        // broken protocol.
        if (error instanceof ApiError || error instanceof ArgumentError) {
          return respond({
            content: [{ type: 'text', text: error.message }],
            isError: true,
          });
        }
        return notification
          ? null
          : failure(id, ERROR.internal, error instanceof Error ? error.message : 'Failed');
      }
    }
    default:
      return notification ? null : failure(id, ERROR.methodNotFound, `Unknown method "${method}"`);
  }
}

/** Enough for a model to read, not so much that one answer fills its window. */
export const MAX_CHARS = 60_000;

export function render(value: unknown): string {
  const text = JSON.stringify(value, null, 1) ?? 'null';
  if (text.length <= MAX_CHARS) return text;
  return `${text.slice(0, MAX_CHARS)}\n… cut at ${MAX_CHARS} characters; ask for fewer rows or a narrower view.`;
}
