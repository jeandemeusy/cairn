import { TOKEN_PLACEHOLDER } from '@/lib/commands';

import type { Token, TokenKind } from './sql-highlight';

/** What a text to copy is written in; without one it is shown plain. */
export type CodeLanguage = 'shell' | 'json';

/** Text whose token to fill in, if any, stands out from the rest. */
function push(out: Token[], text: string, kind: TokenKind) {
  text.split(TOKEN_PLACEHOLDER).forEach((part, at) => {
    if (at) out.push({ text: TOKEN_PLACEHOLDER, kind: 'placeholder' });
    if (part) out.push({ text: part, kind });
  });
}

const JSON_TOKEN =
  /("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|[^"\w-]+|[\w-]+|"/g;

// A quoted text, an option, the command (the first word), or what is between.
const SHELL_TOKEN = /('[^']*')|((?<=\s)--?[A-Za-z][\w-]*)|(^\w+)|[^'\s]+|\s+|'/g;

/** Tokens in the kinds, and so the colours, that SQL has. */
export function highlightCode(text: string, language?: CodeLanguage): Token[] {
  const out: Token[] = [];
  if (!language) push(out, text, 'plain');
  if (language === 'json') {
    for (const [whole, quoted, colon, word, number] of text.matchAll(
      JSON_TOKEN,
    )) {
      if (quoted) {
        push(out, quoted, colon ? 'function' : 'string');
        if (colon) push(out, colon, 'plain');
      } else push(out, whole, word ? 'keyword' : number ? 'number' : 'plain');
    }
  }
  if (language === 'shell') {
    for (const [whole, quoted, option, command] of text.matchAll(SHELL_TOKEN))
      push(
        out,
        whole,
        quoted ? 'string' : option ? 'function' : command ? 'keyword' : 'plain',
      );
  }
  return out;
}
