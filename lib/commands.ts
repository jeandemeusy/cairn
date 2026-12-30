/**
 * The commands the studio offers to copy: reading a result, and connecting an
 * assistant. A token is never written in them, only where it goes: the server
 * keeps a hash of each, so there is none to show.
 */

export const TOKEN_PLACEHOLDER = 'YOUR_API_TOKEN';

/** One argument of a shell command, quoted so that nothing in it is expanded. */
export const shellQuote = (value: string): string =>
  `'${value.replaceAll("'", `'\\''`)}'`;

const authorization = (token: string) => `Authorization: Bearer ${token}`;

/** Reads an address; with `token`, as the account that owns it. */
export function curlCommand(url: string, token?: string): string {
  return token
    ? `curl -H ${shellQuote(authorization(token))} \\\n  ${shellQuote(url)}`
    : `curl ${shellQuote(url)}`;
}

function filters(
  network: string,
  prefix: 'p' | 'v',
  values: Record<string, string | undefined>,
): URLSearchParams {
  const search = new URLSearchParams({ network });
  for (const [name, value] of Object.entries(values)) {
    if (value) search.set(`${prefix}.${name}`, value);
  }
  return search;
}

/** The most rows asked for: as many as the studio shows of a result. */
export const RESULT_ROWS = 10_000;

/** A query's stored result, for these parameters. */
export const resultAddress = (
  origin: string,
  slug: string,
  network: string,
  parameters: Record<string, string | undefined>,
): string => {
  const search = filters(network, 'p', parameters);
  search.set('limit', String(RESULT_ROWS));
  return `${origin}/api/v1/queries/${encodeURIComponent(slug)}/results?${search}`;
};

/**
 * The rows a chart draws, under these dashboard filters. `sources` are those
 * the dashboard is limited to, when it is: `all` would be every one otherwise.
 * `several` are the filters whose value is a list with commas.
 */
export const chartAddress = (
  origin: string,
  id: string,
  network: string,
  variables: Record<string, string | undefined>,
  sources: string[] = [],
  several: string[] = [],
): string => {
  const search = filters(network, 'v', variables);
  for (const source of sources) search.append('source', source);
  for (const name of several)
    if (variables[name]) search.append('several', name);
  return `${origin}/api/v1/visualizations/${encodeURIComponent(id)}/data?${search}`;
};

/** Adds this Cairn's MCP endpoint to Claude Code. */
export function mcpCommand(origin: string, token?: string): string {
  const add = `claude mcp add --transport http cairn ${shellQuote(`${origin}/mcp`)}`;
  return token
    ? `${add} \\\n  --header ${shellQuote(authorization(token))}`
    : add;
}

/** The same as a settings file, in the shape most MCP clients read. */
export function mcpConfig(origin: string, token?: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        cairn: {
          type: 'http',
          url: `${origin}/mcp`,
          ...(token
            ? { headers: { Authorization: `Bearer ${token}` } }
            : {}),
        },
      },
    },
    null,
    2,
  );
}
