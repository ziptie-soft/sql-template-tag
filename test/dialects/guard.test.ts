/** Properties tying the context guard to the independent reference tokenizers.
 *
 * Template text is generated from the fragments that open, close or escape a lexical context.
 * Whenever a renderer accepts such a template, the reference tokenizer must find every value
 * as a token of its own, with its exact content.
 */

import * as fc from 'fast-check';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { inline as pinotInline } from '../../src/dialects/pinot.js';
import {
  bareIdentifier,
  bind,
  inline as snowflakeInline,
  SqlDialectError,
} from '../../src/dialects/snowflake.js';
import { Sql } from '../../src/index.js';
import {
  stringLiterals,
  type Token,
  tokenizePinot,
  tokenizeSnowflake,
} from './tokenizers.js';

const RUNS = 3000;

/** Fragments of template text; `?` and backticks are left out on purpose (the reference
 * tokenizers do not model them). */
const fragment = fc.constantFrom(
  "'",
  "''",
  '"',
  '--',
  '//',
  '/*',
  '*/',
  '/*+',
  '/**',
  '$$',
  '$',
  '\\',
  "\\'",
  '\n',
  '\r',
  '\r\n',
  ' ',
  'a',
  'E',
  'x1',
  '1',
  ':',
  '://',
  '*',
  '/',
  '-',
  '+',
  ',',
  '(',
  ')',
  'é',
  ' ',
);

const chunk = fc
  .array(fragment, { maxLength: 8 })
  .map((parts) => parts.join(''));

/** One to four chunks, so zero to three values. */
const chunks = fc.array(chunk, { minLength: 1, maxLength: 4 });

/** A value that would change the meaning of the query if any part of it left its literal. */
function marker(index: number): string {
  return `m${index}' " \\ $$ -- // /* */ ; \n \r x`;
}

function build(strings: readonly string[]): Sql {
  return new Sql(
    strings,
    strings.slice(1).map((_, index) => marker(index)),
  );
}

/** The rendered text, or `undefined` when the renderer rejects the template. */
function attempt(render: () => string): string | undefined {
  try {
    return render();
  } catch (error) {
    assert.ok(error instanceof SqlDialectError, String(error));
    return undefined;
  }
}

function markerLiterals(tokens: readonly Token[]): string[] {
  return stringLiterals(tokens).filter((value) => /^m\d' /.test(value));
}

function expectMarkers(tokens: readonly Token[], count: number): void {
  assert.deepStrictEqual(
    markerLiterals(tokens),
    Array.from({ length: count }, (_, index) => marker(index)),
  );
}

void describe('context guard properties', async () => {
  await it('pinot inline keeps every value in its own literal', () => {
    let accepted = 0;
    fc.assert(
      fc.property(chunks, (strings) => {
        const text = attempt(() => pinotInline(build(strings)));
        if (text === undefined) {
          return;
        }

        accepted++;
        expectMarkers(tokenizePinot(text), strings.length - 1);
      }),
      { numRuns: RUNS },
    );
    assert.ok(accepted > RUNS / 20, `only ${accepted} templates accepted`);
  });

  await it('snowflake inline keeps every value in its own literal', () => {
    let accepted = 0;
    fc.assert(
      fc.property(chunks, (strings) => {
        const text = attempt(() => snowflakeInline(build(strings)));
        if (text === undefined) {
          return;
        }

        accepted++;
        expectMarkers(tokenizeSnowflake(text), strings.length - 1);
      }),
      { numRuns: RUNS },
    );
    assert.ok(accepted > RUNS / 20, `only ${accepted} templates accepted`);
  });

  await it('snowflake bind keeps every placeholder a token of its own', () => {
    let accepted = 0;
    fc.assert(
      fc.property(chunks, (strings) => {
        const text = attempt(() => bind(build(strings)).sqlText);
        if (text === undefined) {
          return;
        }

        accepted++;
        const placeholders = tokenizeSnowflake(text).filter(
          (token) => token.kind === 'operator' && token.text === '?',
        );
        assert.strictEqual(placeholders.length, strings.length - 1);
      }),
      { numRuns: RUNS },
    );
    assert.ok(accepted > RUNS / 20, `only ${accepted} templates accepted`);
  });

  await it('snowflake bare identifiers never change the context of later values', () => {
    const name = fc
      .array(fc.constantFrom('a', 'Z', '_', '$', '1'), {
        minLength: 1,
        maxLength: 8,
      })
      .map((parts) => parts.join(''));
    fc.assert(
      fc.property(name, chunk, (text, between) => {
        const rendered = attempt(() => {
          const column = bareIdentifier(text);
          return snowflakeInline(
            new Sql(
              ['SELECT ' + column.sql + between + ' ', ' FROM t'],
              [marker(0)],
            ),
          );
        });
        if (rendered !== undefined) {
          expectMarkers(tokenizeSnowflake(rendered), 1);
        }
      }),
      { numRuns: RUNS },
    );
  });
});
