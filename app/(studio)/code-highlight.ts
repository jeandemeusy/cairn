import type { Token, TokenKind } from './sql-highlight';

/** What a text to copy is written in; without one it is shown plain. */
export type CodeLanguage = 'shell' | 'json';

const JSON_TOKEN =
  /("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|[^"\w-]+|[\w-]+|"/g;

// A quoted text, an option, the command (the first word), or what is between.
const SHELL_TOKEN = /('[^']*')|((?<=\s)--?[A-Za-z][\w-]*)|(^\w+)|[^'\s]+|\s+|'/g;

/** Tokens in the kinds, and so the colours, that SQL has. */
export function highlightCode(text: string, language?: CodeLanguage): Token[] {
  if (!language) return [{ text, kind: 'plain' }];
  const out: Token[] = [];
  const push = (part: string, kind: TokenKind) =>
    out.push({ text: part, kind });
  if (language === 'json') {
    for (const [whole, quoted, colon, word, number] of text.matchAll(
      JSON_TOKEN,
    )) {
      if (quoted) {
        push(quoted, colon ? 'function' : 'string');
        if (colon) push(colon, 'plain');
      } else push(whole, word ? 'keyword' : number ? 'number' : 'plain');
    }
  }
  if (language === 'shell') {
    for (const [whole, quoted, option, command] of text.matchAll(SHELL_TOKEN))
      push(
        whole,
        quoted ? 'string' : option ? 'function' : command ? 'keyword' : 'plain',
      );
  }
  return out;
}
