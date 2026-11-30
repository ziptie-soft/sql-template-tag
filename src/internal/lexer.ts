/** Lexical context guard for dialect renderers.
 *
 * `assertValueBoundaries` walks the template chunks of a `Sql` (`strings`) and checks that
 * every value position, which sits between chunk `i` and chunk `i + 1`, falls in plain SQL
 * text: never inside a string literal, a quoted identifier or a comment. It also rejects
 * any context still open at the end of the text, except a trailing line comment.
 *
 * Security contract:
 * - A value never lands inside quotes or comments, so a rendered literal or placeholder
 *   cannot be swallowed by, or break out of, a surrounding context.
 * - `raw()` text is part of `strings`, so it is lexed too: `${raw("'")}${v}${raw("'")}`
 *   is rejected.
 * - The lexer cannot tell whether `raw()` text is itself malicious. `raw(untrusted)`,
 *   including untrusted text inside a literal, stays a trusted-input escape hatch.
 *
 * The scan is one linear pass with `charCodeAt`: no `join`, no regex, no backtracking and
 * no per-character allocation. Two-character tokens (`--`, `/*`, `*\/`, `//`, `$$`, `''`)
 * are only recognised within one chunk, because a value is inserted at every chunk
 * boundary. Text that tokenizers may read differently fails closed with an `ambiguous …`
 * error instead of being guessed at: a `/*` inside a block comment (comments do not nest),
 * a carriage return on its own inside a line comment, a `$$` glued to a digit, and a few
 * rarer shapes documented next to their checks.
 *
 * @packageDocumentation
 * @internal
 */

import { SqlDialectError, type Dialect } from './errors.js';

/** Per-dialect lexer switches.
 *
 * @internal
 */
export interface LexerConfig {
  /** Dialect reported in errors. */
  readonly dialect: Dialect;
  /** Inside `'…'`, a backslash escapes the next character (Snowflake). */
  readonly backslashInStrings: boolean;
  /** `$$…$$` strings (Snowflake). */
  readonly dollarQuoted: boolean;
  /** `//` line comments. */
  readonly slashSlashComment: boolean;
  /** `` `…` `` quoted context with a doubled backtick escape. */
  readonly backtick: boolean;
  /** A `?` or `:1` placeholder in plain SQL text throws (Snowflake bind mode, which emits
   * `?` placeholders). */
  readonly forbidBareQuestionMark: boolean;
  /** Calcite token shapes: `/*+ … *\/` hints, `/** … *\/` comments and `E'…'` strings. */
  readonly calcite: boolean;
}

/** Lexer config for Apache Pinot (Calcite): no backslash escapes, `//` comments, backtick
 * identifiers.
 *
 * @internal
 */
export const PINOT_LEXER: LexerConfig = Object.freeze({
  dialect: 'pinot',
  backslashInStrings: false,
  dollarQuoted: false,
  slashSlashComment: true,
  backtick: true,
  forbidBareQuestionMark: false,
  calcite: true,
});

/** Lexer config for Snowflake `bind`, which rejects a bare `?` in template text.
 *
 * @internal
 */
export const SNOWFLAKE_BIND_LEXER: LexerConfig = Object.freeze({
  dialect: 'snowflake',
  backslashInStrings: true,
  dollarQuoted: true,
  slashSlashComment: true,
  backtick: true,
  forbidBareQuestionMark: true,
  calcite: false,
});

/** Lexer config for Snowflake `inline`, where a bare `?` in template text is allowed.
 *
 * @internal
 */
export const SNOWFLAKE_INLINE_LEXER: LexerConfig = Object.freeze({
  ...SNOWFLAKE_BIND_LEXER,
  forbidBareQuestionMark: false,
});

// Lexer states. Openers of the comment and dollar states are two or three characters wide.
const NORMAL = 0;
const SINGLE_QUOTE = 1;
const DOUBLE_QUOTE = 2;
const BACKTICK = 3;
const LINE_COMMENT = 4;
const BLOCK_COMMENT = 5;
const DOLLAR_QUOTE = 6;
const HINT_COMMENT = 7;

/** Context names for error reasons, indexed by state. */
const CONTEXT_NAMES: readonly string[] = [
  'plain text',
  'string literal',
  'quoted identifier',
  'backtick identifier',
  'line comment',
  'block comment',
  'dollar-quoted string',
  'hint comment',
];

/** Opener width in characters, indexed by state. */
const OPENER_WIDTH: readonly number[] = [0, 1, 1, 1, 2, 2, 2, 3];

const LF = 0x0a;
const CR = 0x0d;
const DOUBLE_QUOTE_CHAR = 0x22;
const DOLLAR = 0x24;
const SINGLE_QUOTE_CHAR = 0x27;
const STAR = 0x2a;
const PLUS = 0x2b;
const DASH = 0x2d;
const SLASH = 0x2f;
const DIGIT_0 = 0x30;
const DIGIT_9 = 0x39;
const COLON = 0x3a;
const QUESTION = 0x3f;
const UPPER_E = 0x45;
const BACKSLASH = 0x5c;
const BACKTICK_CHAR = 0x60;
const LOWER_E = 0x65;

function createCharacterTable(characters: string): Uint8Array {
  const table = new Uint8Array(128);
  for (let i = 0; i < characters.length; i++) {
    table[characters.charCodeAt(i)] = 1;
  }

  return table;
}

/** Characters that may open a context (or throw) in plain text. */
const TRIGGERS = createCharacterTable('\'"`-/$?:');
/** Characters that make a following `$$` part of an identifier (`a$$b`). */
const IDENTIFIER_CHARS = createCharacterTable(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$',
);

/** Mutable lexer state carried across chunks. */
interface LexState {
  state: number;
  /** The open context only tolerates text that every supported tokenizer reads alike:
   * a string literal rejects backslashes, a line comment rejects context openers. */
  strict: boolean;
}

/** Text that tokenizers are known, or suspected, to read differently is rejected rather than
 * guessed at. It is a template-text error, so it carries no value index. */
function ambiguous(cfg: LexerConfig, what: string, index: number): never {
  throw new SqlDialectError(
    cfg.dialect,
    'ambiguous ' + what + ' in template text (chunk ' + String(index) + ')',
  );
}

function isDigit(code: number): boolean {
  return code >= DIGIT_0 && code <= DIGIT_9;
}

function isWordChar(code: number): boolean {
  return code >= 128 || IDENTIFIER_CHARS[code] === 1;
}

function blockOpener(
  chunk: string,
  i: number,
  cfg: LexerConfig,
  index: number,
): number {
  if (!cfg.calcite) {
    return BLOCK_COMMENT;
  }

  const third = chunk.charCodeAt(i + 2);
  if (third === PLUS) {
    return HINT_COMMENT;
  }

  // `/**` plus one more character opens a doc comment, so the closer is read differently.
  if (
    third === STAR &&
    chunk.charCodeAt(i + 3) === STAR &&
    chunk.charCodeAt(i + 4) === SLASH
  ) {
    return ambiguous(cfg, '`/***/`', index);
  }

  return BLOCK_COMMENT;
}

function slashOpener(
  chunk: string,
  i: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  const next = chunk.charCodeAt(i + 1);
  if (next === STAR) {
    return blockOpener(chunk, i, cfg, index);
  }

  if (next !== SLASH || !cfg.slashSlashComment) {
    return NORMAL;
  }

  // `://` may be a URL rather than a comment; the rest of the line must read the same both ways.
  st.strict = i > 0 && chunk.charCodeAt(i - 1) === COLON;
  return LINE_COMMENT;
}

function dashOpener(chunk: string, i: number, st: LexState): number {
  if (chunk.charCodeAt(i + 1) !== DASH) {
    return NORMAL;
  }

  st.strict = false;
  return LINE_COMMENT;
}

function dollarOpener(
  chunk: string,
  i: number,
  start: number,
  cfg: LexerConfig,
  index: number,
): number {
  if (!cfg.dollarQuoted || chunk.charCodeAt(i + 1) !== DOLLAR) {
    return NORMAL;
  }

  // At chunk start the previous character is a value, which never joins an identifier.
  if (i === 0) {
    return DOLLAR_QUOTE;
  }

  const previous = chunk.charCodeAt(i - 1);
  // After a digit or a non-ASCII character, or directly after a closing `$$`, tokenizers may
  // disagree on whether `$$` continues a word or opens a string.
  if (
    previous >= 128 ||
    isDigit(previous) ||
    (previous === DOLLAR && i === start)
  ) {
    return ambiguous(cfg, '`$$`', index);
  }

  return IDENTIFIER_CHARS[previous] === 1 ? NORMAL : DOLLAR_QUOTE;
}

/** A misplaced placeholder is a template-text error, not a value error, so it carries no
 * value index. */
function barePlaceholder(
  cfg: LexerConfig,
  placeholder: string,
  index: number,
): never {
  throw new SqlDialectError(
    cfg.dialect,
    'bare `' +
      placeholder +
      '` placeholder in template text (chunk ' +
      String(index) +
      '); use a value instead',
  );
}

function questionMark(cfg: LexerConfig, index: number): number {
  return cfg.forbidBareQuestionMark ? barePlaceholder(cfg, '?', index) : NORMAL;
}

/** `:1` is a positional placeholder for the driver; `::1` and `:name` are not. */
function colon(
  chunk: string,
  i: number,
  cfg: LexerConfig,
  index: number,
): number {
  if (
    cfg.forbidBareQuestionMark &&
    isDigit(chunk.charCodeAt(i + 1)) &&
    (i === 0 || chunk.charCodeAt(i - 1) !== COLON)
  ) {
    return barePlaceholder(cfg, ':N', index);
  }

  return NORMAL;
}

function singleQuoteOpener(
  chunk: string,
  i: number,
  cfg: LexerConfig,
  st: LexState,
): number {
  // An `E'…'` string processes backslash escapes in newer Calcite versions only. The `E`
  // counts unless it ends a longer word (`LIKE'…'`).
  const previous = cfg.calcite && i > 0 ? chunk.charCodeAt(i - 1) : 0;
  st.strict =
    (previous === UPPER_E || previous === LOWER_E) &&
    (i === 1 || !isWordChar(chunk.charCodeAt(i - 2)));
  return SINGLE_QUOTE;
}

/** The state opened by the trigger character at `i`, or NORMAL. */
function openerAt(
  chunk: string,
  i: number,
  start: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  switch (chunk.charCodeAt(i)) {
    case SINGLE_QUOTE_CHAR:
      return singleQuoteOpener(chunk, i, cfg, st);
    case DOUBLE_QUOTE_CHAR:
      return DOUBLE_QUOTE;
    case BACKTICK_CHAR:
      return cfg.backtick ? BACKTICK : NORMAL;
    case DASH:
      return dashOpener(chunk, i, st);
    case SLASH:
      return slashOpener(chunk, i, cfg, st, index);
    case DOLLAR:
      return dollarOpener(chunk, i, start, cfg, index);
    case COLON:
      return colon(chunk, i, cfg, index);
    default:
      // Only `?` is left among TRIGGERS.
      return questionMark(cfg, index);
  }
}

function scanNormal(
  chunk: string,
  start: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  const length = chunk.length;
  for (let i = start; i < length; i++) {
    const code = chunk.charCodeAt(i);
    if (code >= 128 || TRIGGERS[code] === 0) {
      continue;
    }

    const state = openerAt(chunk, i, start, cfg, st, index);
    if (state !== NORMAL) {
      st.state = state;
      return i + (OPENER_WIDTH[state] as number);
    }
  }

  return length;
}

// Backslash handling inside a quoted context.
const BACKSLASH_PLAIN = 0;
const BACKSLASH_ESCAPES = 1;
const BACKSLASH_REJECTED = 2;

/** Scan a quoted context closed by `quote`, where a doubled quote escapes itself. */
function scanQuoted(
  chunk: string,
  start: number,
  quote: number,
  backslash: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  const length = chunk.length;
  for (let i = start; i < length; i++) {
    const code = chunk.charCodeAt(i);
    if (code === BACKSLASH && backslash !== BACKSLASH_PLAIN) {
      if (backslash === BACKSLASH_REJECTED) {
        return ambiguous(cfg, "backslash in an `E'…'` string", index);
      }

      // Skip the escaped character. A trailing `\` leaves the string open.
      i++;
    } else if (code === quote) {
      if (chunk.charCodeAt(i + 1) !== quote) {
        st.state = NORMAL;
        return i + 1;
      }

      i++;
    }
  }

  return length;
}

/** In a strict line comment, anything that would matter outside a comment is rejected. */
function strictCommentChar(
  chunk: string,
  i: number,
  code: number,
  cfg: LexerConfig,
  index: number,
): void {
  const next = chunk.charCodeAt(i + 1);
  if (
    code === SINGLE_QUOTE_CHAR ||
    code === DOUBLE_QUOTE_CHAR ||
    code === BACKTICK_CHAR ||
    (code === SLASH && next === STAR) ||
    (code === DOLLAR && next === DOLLAR)
  ) {
    ambiguous(cfg, '`//` after `:`', index);
  }

  if (code === QUESTION) {
    questionMark(cfg, index);
  }
}

function scanLineComment(
  chunk: string,
  start: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  const length = chunk.length;
  const strict = st.strict;
  for (let i = start; i < length; i++) {
    const code = chunk.charCodeAt(i);
    if (code === LF) {
      st.state = NORMAL;
      return i + 1;
    }

    // CRLF ends the comment at its LF. A CR on its own ends it for some tokenizers only.
    if (code === CR && i + 1 < length && chunk.charCodeAt(i + 1) !== LF) {
      return ambiguous(cfg, 'carriage return in a line comment', index);
    }

    if (strict) {
      strictCommentChar(chunk, i, code, cfg, index);
    }
  }

  return length;
}

/** The first `*\/` closes the comment. Block comments do not nest in either dialect, so a
 * nested opener is rejected rather than counted. */
function scanBlockComment(
  chunk: string,
  start: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  const length = chunk.length;
  for (let i = start; i + 1 < length; i++) {
    const code = chunk.charCodeAt(i);
    const next = chunk.charCodeAt(i + 1);
    if (code === STAR && next === SLASH) {
      st.state = NORMAL;
      return i + 2;
    }

    if (code === SLASH && next === STAR) {
      return ambiguous(cfg, '`/*` inside a block comment', index);
    }
  }

  return length;
}

/** Whether `code` followed by `next` starts a comment or is a backslash. */
function hintHazard(code: number, next: number): boolean {
  return (
    code === BACKSLASH ||
    (code === SLASH && (next === STAR || next === SLASH)) ||
    (code === DASH && next === DASH)
  );
}

function isQuote(code: number): boolean {
  return (
    code === SINGLE_QUOTE_CHAR ||
    code === DOUBLE_QUOTE_CHAR ||
    code === BACKTICK_CHAR
  );
}

/** `/*+ … *\/` is a comment for some tokenizers and a token list for others. It is accepted
 * only when both readings end at the same `*\/`: no `*\/` inside a quoted part, no comment
 * opener outside one and no backslash. A hint always ends in the chunk that opens it, since a
 * value inside one throws, so the open quote is tracked locally. */
function scanHintComment(
  chunk: string,
  start: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  const length = chunk.length;
  let quote = -1;
  for (let i = start; i < length; i++) {
    const code = chunk.charCodeAt(i);
    const next = chunk.charCodeAt(i + 1);
    if (code === quote) {
      quote = -1;
    } else if (code === BACKSLASH) {
      return ambiguous(cfg, 'backslash in a hint comment', index);
    } else if (quote !== -1) {
      if (code === STAR && next === SLASH) {
        return ambiguous(cfg, '`*/` in a quoted part of a hint comment', index);
      }
    } else if (isQuote(code)) {
      quote = code;
    } else if (code === STAR && next === SLASH) {
      st.state = NORMAL;
      return i + 2;
    } else if (hintHazard(code, next)) {
      return ambiguous(cfg, 'comment inside a hint comment', index);
    }
  }

  return length;
}

function scanDollarQuote(chunk: string, start: number, st: LexState): number {
  const length = chunk.length;
  for (let i = start; i + 1 < length; i++) {
    if (chunk.charCodeAt(i) === DOLLAR && chunk.charCodeAt(i + 1) === DOLLAR) {
      st.state = NORMAL;
      return i + 2;
    }
  }

  return length;
}

function singleQuoteBackslash(cfg: LexerConfig, st: LexState): number {
  if (st.strict) {
    return BACKSLASH_REJECTED;
  }

  return cfg.backslashInStrings ? BACKSLASH_ESCAPES : BACKSLASH_PLAIN;
}

/** Scan from `start` until the state changes or the chunk ends; returns the next position. */
function step(
  chunk: string,
  start: number,
  cfg: LexerConfig,
  st: LexState,
  index: number,
): number {
  switch (st.state) {
    case NORMAL:
      return scanNormal(chunk, start, cfg, st, index);
    case SINGLE_QUOTE:
      return scanQuoted(
        chunk,
        start,
        SINGLE_QUOTE_CHAR,
        singleQuoteBackslash(cfg, st),
        cfg,
        st,
        index,
      );
    case DOUBLE_QUOTE:
      return scanQuoted(
        chunk,
        start,
        DOUBLE_QUOTE_CHAR,
        BACKSLASH_PLAIN,
        cfg,
        st,
        index,
      );
    case BACKTICK:
      return scanQuoted(
        chunk,
        start,
        BACKTICK_CHAR,
        BACKSLASH_PLAIN,
        cfg,
        st,
        index,
      );
    case LINE_COMMENT:
      return scanLineComment(chunk, start, cfg, st, index);
    case BLOCK_COMMENT:
      return scanBlockComment(chunk, start, cfg, st, index);
    case HINT_COMMENT:
      return scanHintComment(chunk, start, cfg, st, index);
    default:
      return scanDollarQuote(chunk, start, st);
  }
}

/** Throw unless every value position in `strings` falls in plain SQL text.
 *
 * `strings` are the `Sql.strings` chunks; value `i` sits between chunk `i` and `i + 1`.
 * Throws `SqlDialectError` with reason `value inside <context>` and the value index, or
 * `unterminated <context>` without an index when a context other than a line comment is
 * still open at the end. In bind mode (`forbidBareQuestionMark`), a `?` or `:1` in plain text
 * throws without an index, as does `ambiguous …` text in any mode; the reason names the chunk
 * that holds it.
 *
 * @internal
 */
export function assertValueBoundaries(
  strings: readonly string[],
  cfg: LexerConfig,
): void {
  const st: LexState = { state: NORMAL, strict: false };
  const last = strings.length - 1;
  for (let index = 0; index <= last; index++) {
    const chunk = strings[index] as string;
    const length = chunk.length;
    let i = 0;
    while (i < length) {
      i = step(chunk, i, cfg, st, index);
    }

    if (index < last && st.state !== NORMAL) {
      throw new SqlDialectError(
        cfg.dialect,
        'value inside ' + (CONTEXT_NAMES[st.state] as string),
        index,
      );
    }
  }

  if (st.state !== NORMAL && st.state !== LINE_COMMENT) {
    throw new SqlDialectError(
      cfg.dialect,
      'unterminated ' + (CONTEXT_NAMES[st.state] as string),
    );
  }
}
