import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { paletteOf } from '../app/chart-theme';

/**
 * Text contrast over the design tokens in `app/globals.css`, in the light,
 * dark and neubrutal styles. Tokens are read from the stylesheet, so a change
 * there is checked here. WCAG AA asks 4.5:1 for text.
 */
const AA = 4.5;
const css = readFileSync(
  new URL('../app/globals.css', import.meta.url),
  'utf8',
);

function declarations(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `no ${selector} block`);
  const body = css.slice(
    css.indexOf('{', start) + 1,
    css.indexOf('\n}', start),
  );
  return new Map(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [
      match[1],
      match[2].trim(),
    ]),
  );
}

const LIGHT = declarations(':root');
const OVERRIDES = {
  light: new Map<string, string>(),
  dark: declarations(":root[data-theme='dark']:not([data-style='neubrutal'])"),
  neubrutal: declarations("[data-style='neubrutal']"),
};

type Rgba = [number, number, number, number];

function token(name: string, style: keyof typeof OVERRIDES): string {
  const value = OVERRIDES[style].get(name) ?? LIGHT.get(name);
  assert.ok(value, `${name} is not defined in ${style}`);
  const reference = value.match(/^var\((--[\w-]+)\)$/);
  return reference ? token(reference[1], style) : value;
}

function parse(value: string): Rgba {
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const digits =
      hex[1].length === 3
        ? [...hex[1]].map((digit) => digit + digit)
        : (hex[1].match(/../g) as string[]);
    const [r, g, b] = digits.map((pair) => parseInt(pair, 16));
    return [r, g, b, 1];
  }
  const fn = value.match(
    /^rgb\(([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)$/,
  );
  assert.ok(fn, `cannot read colour ${value}`);
  return [+fn[1], +fn[2], +fn[3], fn[4] === undefined ? 1 : +fn[4]];
}

/** `top` laid over an opaque `under`. */
function over(top: Rgba, under: Rgba): Rgba {
  const [r, g, b, a] = top;
  return [
    r * a + under[0] * (1 - a),
    g * a + under[1] * (1 - a),
    b * a + under[2] * (1 - a),
    1,
  ];
}

function luminance([r, g, b]: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const unit = channel / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export function contrast(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const colour = (name: string, style: keyof typeof OVERRIDES) =>
  parse(token(name, style));

describe('text contrast of the design tokens', () => {
  for (const style of ['light', 'dark', 'neubrutal'] as const) {
    describe(style, () => {
      const grounds = ['--paper', '--surface', '--surface-alt'];
      for (const text of [
        '--ink',
        '--ink-soft',
        '--muted',
        '--muted-2',
        '--muted-3',
        '--footer-muted',
      ]) {
        for (const ground of grounds) {
          it(`${text} on ${ground}`, () => {
            const ratio = contrast(colour(text, style), colour(ground, style));
            assert.ok(ratio >= AA, `${ratio.toFixed(2)}:1`);
          });
        }
      }

      for (const ground of ['--surface', '--paper']) {
        it(`--danger-ink on ${ground}`, () => {
          const ratio = contrast(
            colour('--danger-ink', style),
            colour(ground, style),
          );
          assert.ok(ratio >= AA, `${ratio.toFixed(2)}:1`);
        });
      }

      // A control's edge and its focus ring are graphics: WCAG asks 3:1.
      for (const ground of ['--paper', '--surface', '--surface-alt']) {
        it(`--input-border on ${ground}`, () => {
          const ratio = contrast(
            colour('--input-border', style),
            colour(ground, style),
          );
          assert.ok(ratio >= 3, `${ratio.toFixed(2)}:1`);
        });

        it(`the focus ring on ${ground}`, () => {
          const ring = token('--focus-ring', style);
          const mixed = ring.match(
            /color-mix\(in srgb, var\((--[\w-]+)\) (\d+)%, transparent\)/,
          );
          const band = ring.match(/0 0 0 \d+px (var\(--[\w-]+\))$/);
          const under = colour(ground, style);
          const paint = mixed
            ? over(
                [
                  ...colour(mixed[1], style).slice(0, 3),
                  +mixed[2] / 100,
                ] as Rgba,
                under,
              )
            : colour((band as RegExpMatchArray)[1].slice(4, -1), style);
          const ratio = contrast(paint, under);
          assert.ok(ratio >= 3, `${ratio.toFixed(2)}:1`);
        });
      }

      for (const [text, halo] of [
        ['--warn-ink', '--warn-halo'],
        ['--ok-ink', '--ok-halo'],
      ]) {
        it(`${text} on its tint over the surface`, () => {
          const surface = colour('--surface', style);
          const ratio = contrast(
            colour(text, style),
            over(colour(halo, style), surface),
          );
          assert.ok(ratio >= AA, `${ratio.toFixed(2)}:1`);
        });
      }
    });
  }
});

/**
 * Code in the SQL editor is text on the editor's surface. Keywords, functions
 * and numbers have tokens of their own here; strings are `--warn-ink` and
 * comments `--muted`, as `studio.css` maps them.
 */
describe('SQL syntax contrast', () => {
  const studio = readFileSync(
    new URL('../app/(studio)/studio.css', import.meta.url),
    'utf8',
  );

  it('studio.css leaves the keyword, function and number colours to the tokens', () => {
    for (const name of ['--sql-keyword', '--sql-function', '--sql-number'])
      assert.ok(!studio.includes(`${name}:`), `${name} is set in studio.css`);
    assert.match(studio, /--sql-string: var\(--warn-ink\);/);
    assert.match(studio, /--sql-comment: var\(--muted\);/);
  });

  for (const style of ['light', 'dark', 'neubrutal'] as const) {
    for (const text of [
      '--sql-keyword',
      '--sql-function',
      '--sql-number',
      '--warn-ink',
      '--muted',
    ]) {
      it(`${style}: ${text} on the editor surface`, () => {
        const ratio = contrast(colour(text, style), colour('--surface', style));
        assert.ok(ratio >= AA, `${ratio.toFixed(2)}:1`);
      });
    }
  }
});

describe('chart text contrast', () => {
  const cases = [
    ['editorial', 'light'],
    ['editorial', 'dark'],
    ['neubrutal', 'light'],
  ] as const;
  for (const [style, theme] of cases) {
    const palette = paletteOf(style, theme);
    for (const [name, text] of [
      ['axis labels', palette.axis.fill],
      ['legend text', palette.muted],
      ['ink', palette.ink],
    ]) {
      it(`${style} ${theme}: ${name} on the surface`, () => {
        const ratio = contrast(parse(text), parse(palette.surface));
        assert.ok(ratio >= AA, `${ratio.toFixed(2)}:1`);
      });
    }
  }
});

describe('neubrutal fills', () => {
  const pairs = [
    ['--on-primary', '--primary'],
    ['--on-ink', '--ink'],
    ['--ink', '--yellow'],
    ['--ink', '--danger'],
    ['--ink', '--ok'],
    ['--ink', '--warn'],
    ['--yellow', '--ink'],
  ];
  for (const [text, fill] of pairs) {
    it(`${text} on ${fill}`, () => {
      const ratio = contrast(
        colour(text, 'neubrutal'),
        colour(fill, 'neubrutal'),
      );
      assert.ok(ratio >= AA, `${ratio.toFixed(2)}:1`);
    });
  }
});

describe('neubrutal chart series', () => {
  const palette = paletteOf('neubrutal');
  const plot = parse(palette.surface);
  const series = [
    palette.accent,
    palette.accent2,
    palette.accent3,
    palette.seriesNeutral,
    palette.seriesTotal,
    ...palette.categorical,
  ];

  // The site's chart colours are light (the yellow is 1.4:1 on the plot), so a
  // series is never told apart by its fill alone: bars and areas are outlined
  // in ink and a line is cased in it. What has to hold is the ink's contrast
  // with the plot and with every fill, which is what separates them.
  it('every series is outlined in an ink that is 3:1 against the plot and the fill', () => {
    assert.ok(palette.barStroke);
    const ink = parse(palette.barStroke);
    assert.ok(contrast(ink, plot) >= 3);
    for (const hex of series) {
      const ratio = contrast(ink, parse(hex));
      assert.ok(ratio >= 3, `${hex} against its outline is ${ratio.toFixed(2)}:1`);
    }
  });

  it('the grid is a thin solid rule, not a dotted one', () => {
    assert.equal(palette.gridDash, '0');
    assert.ok(contrast(parse(palette.grid), plot) >= 3);
  });

  // The Machado et al. (2009) matrices at full severity, in linear RGB.
  const SIMULATE = {
    protanopia: [
      [0.152286, 1.052583, -0.204868],
      [0.114503, 0.786281, 0.099216],
      [-0.003882, -0.048116, 1.051998],
    ],
    deuteranopia: [
      [0.367322, 0.860646, -0.227968],
      [0.280085, 0.672501, 0.047413],
      [-0.01182, 0.04294, 0.968881],
    ],
  };
  const toLinear = (channel: number) => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  function lab(linear: number[]): number[] {
    const [r, g, b] = linear;
    const f = (t: number) =>
      t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  function seen(hex: string, kind: keyof typeof SIMULATE | 'normal') {
    const [r, g, b] = parse(hex).slice(0, 3).map(toLinear);
    if (kind === 'normal') return lab([r, g, b]);
    return lab(
      SIMULATE[kind].map((row) => clamp(row[0] * r + row[1] * g + row[2] * b)),
    );
  }

  for (const kind of ['normal', 'protanopia', 'deuteranopia'] as const) {
    it(`the first six series are apart for ${kind} vision`, () => {
      const first = [
        palette.accent,
        palette.accent2,
        palette.accent3,
        ...palette.categorical.slice(3, 6),
      ];
      for (let a = 0; a < first.length; a += 1) {
        for (let b = a + 1; b < first.length; b += 1) {
          const [p, q] = [seen(first[a], kind), seen(first[b], kind)];
          const distance = Math.hypot(...p.map((v, i) => v - q[i]));
          assert.ok(
            distance >= 8,
            `${first[a]} and ${first[b]}: ${distance.toFixed(1)}`,
          );
        }
      }
    });
  }
});
