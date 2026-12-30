'use client';

import Link from 'next/link';
import { useState } from 'react';

import {
  curlCommand,
  mcpCommand,
  mcpConfig,
  TOKEN_PLACEHOLDER,
} from '@/lib/commands';

import { CopyField, useOrigin } from '../../copy-field';
import { useSession } from '../../session';

/** Reading this Cairn from elsewhere: commands with its own address in them. */
export function Connect({ mcp }: { mcp: boolean }) {
  const { member } = useSession();
  const origin = useOrigin();
  const [anonymous, setAnonymous] = useState(false);
  // Someone signed out has no token to put in; until that is known, assume one.
  const token = member !== null && !anonymous ? TOKEN_PLACEHOLDER : undefined;

  return (
    <main className="studio-page studio-medium">
      <header className="page-head">
        <div>
          <h1>MCP and API</h1>
          <p className="studio-muted">
            Read this Cairn from an assistant or a script. Nothing here can
            change anything.
          </p>
        </div>
      </header>

      <section className="card connect-card">
        <h2>Who reads</h2>
        {member === undefined ? null : member ? (
          <>
            <fieldset className="segmented">
              <legend className="sr-only">Who reads</legend>
              <button
                type="button"
                aria-pressed={!anonymous}
                onClick={() => setAnonymous(false)}
              >
                Your account
              </button>
              <button
                type="button"
                aria-pressed={anonymous}
                onClick={() => setAnonymous(true)}
              >
                Anyone
              </button>
            </fieldset>
            <p className="token-hint">
              {anonymous ? (
                'No token: only what is public or unlisted.'
              ) : (
                <>
                  What your account reads. Put one of your{' '}
                  <Link href="/settings/tokens">API tokens</Link> in place of{' '}
                  <code>{TOKEN_PLACEHOLDER}</code>, and treat it like a
                  password.
                </>
              )}
            </p>
          </>
        ) : (
          <p className="token-hint">
            Without an account: only what is public or unlisted.
          </p>
        )}
      </section>

      <section className="card connect-card">
        <h2>An assistant, over MCP</h2>
        {mcp ? (
          <>
            <p className="token-hint">
              It can then list the dashboards and queries, read their stored
              results and find the SQL behind a figure.
            </p>
            <CopyField
              label="Claude Code"
              text={mcpCommand(origin, token)}
              language="shell"
            />
            <CopyField
              label="Other clients"
              text={mcpConfig(origin, token)}
              language="json"
            />
          </>
        ) : (
          <p className="token-hint">
            MCP is turned off on this Cairn, by <code>CAIRN_MCP</code> in its
            environment.
          </p>
        )}
      </section>

      <section className="card connect-card">
        <h2>A script, over the API</h2>
        <p className="token-hint">
          Lists the dashboards. For the rows of a query or a chart, choose{' '}
          <strong>Use in code</strong> under its stored result or in its
          tile&rsquo;s menu.
        </p>
        <CopyField
          label="Command"
          text={curlCommand(`${origin}/api/v1/dashboards`, token)}
          language="shell"
        />
      </section>
    </main>
  );
}
