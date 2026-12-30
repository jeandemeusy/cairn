/** `CAIRN_MCP=off` (or false, 0, no) takes the MCP endpoint down. Read on every request. */
export function enabled(): boolean {
  return !['off', 'false', '0', 'no'].includes(
    process.env.CAIRN_MCP?.trim().toLowerCase() ?? '',
  );
}
