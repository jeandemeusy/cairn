import { handleMcp, notAllowed } from '@/lib/mcp/endpoint';

export const dynamic = 'force-dynamic';

/**
 * The MCP server over HTTP: stateless, one JSON-RPC message per POST. See
 * lib/mcp/endpoint.ts. Every other method answers 405.
 */
export const POST = handleMcp;
export const GET = notAllowed;
export const DELETE = notAllowed;
export const PUT = notAllowed;
export const PATCH = notAllowed;
export const OPTIONS = notAllowed;
