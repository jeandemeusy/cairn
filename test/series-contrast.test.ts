import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { paletteOf, rampColor, type Palette } from "../app/chart-theme";

/**
 * Chart marks in the editorial look, light and dark. WCAG 1.4.11 asks 3:1 for
 * graphics against the plot background. Colour alone must not be the only cue
 * between neighbouring series, so each pair of the ramp stops must also sit a
 * minimum OKLab distance apart (0.05, about one just-noticeable step), for
 * normal vision and for simulated protanopia and deuteranopia. Twelve hues
 * cannot all stay apart for colour-blind readers, so the colour-blind check
 * covers the six-colour ramp; the categorical roster is checked for normal
 * vision, and its legend order and tooltips carry the rest.
 */
const GRAPHIC = 3;
const MIN_DISTANCE = 0.05;

type Rgb = [number, number, number];

function parse(value: string): Rgb {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    return [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16)) as Rgb;
  }
  const fn = value.match(/^rgb\((\d+) (\d+) (\d+)\)$/);
  assert.ok(fn, `cannot read colour ${value}`);
  return [+fn[1], +fn[2], +fn[3]];
}

const linear = (channel: number): number => {
  const unit = channel / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
};

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

type Matrix = readonly [Rgb, Rgb, Rgb];

// Machado et al. 2009, severity 1.0, applied to linear RGB.
const PROTAN: Matrix = [
  [0.152286, 1.052583, -0.204868],
  [0.114503, 0.786281, 0.099216],
  [-0.003882, -0.048116, 1.051998],
];
const DEUTAN: Matrix = [
  [0.367322, 0.860646, -0.227968],
  [0.280085, 0.672501, 0.047413],
  [-0.01182, 0.04294, 0.968881],
];

function oklab(rgb: Rgb, vision?: Matrix): Rgb {
  let [r, g, b] = rgb.map(linear);
  if (vision) {
    [r, g, b] = vision.map((row) =>
      Math.min(1, Math.max(0, row[0] * r + row[1] * g + row[2] * b)),
    );
  }
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function distance(a: Rgb, b: Rgb, vision?: Matrix): number {
  const [p, q] = [oklab(a, vision), oklab(b, vision)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

const VISIONS: [string, Matrix | undefined][] = [
  ["normal vision", undefined],
  ["protanopia", PROTAN],
  ["deuteranopia", DEUTAN],
];

function marks(palette: Palette): [string, Rgb][] {
  const list: [string, string][] = [
    ["accent", palette.accent],
    ["accent2", palette.accent2],
    ["accent3", palette.accent3],
    ["seriesNeutral", palette.seriesNeutral],
    ["seriesTotal", palette.seriesTotal],
    ...palette.categorical.map((c, at): [string, string] => [
      `categorical ${at}`,
      c,
    ]),
    ...palette.rampColors.map((c, at): [string, string] => [
      `ramp ${at}`,
      `rgb(${c.join(" ")})`,
    ]),
    // Blended series colours, as drawn when a roster is longer than the ramp.
    ...Array.from({ length: 17 }, (_, at): [string, string] => [
      `ramp blend ${at}/16`,
      rampColor(palette, at, 17),
    ]),
  ];
  return list.map(([name, value]) => [name, parse(value)]);
}

for (const theme of ["light", "dark"] as const) {
  const palette = paletteOf("editorial", theme);
  const ground = parse(palette.surface);

  describe(`editorial ${theme} series colours`, () => {
    for (const [name, rgb] of marks(palette)) {
      it(`${name} holds 3:1 on the plot background`, () => {
        const ratio = contrast(rgb, ground);
        assert.ok(ratio >= GRAPHIC, `${ratio.toFixed(2)}:1`);
      });
    }

    const stops = (list: readonly string[]) => list.map(parse);
    const rosters: [string, Rgb[]][] = [
      ["ramp", palette.rampColors.map((c) => c.slice() as Rgb)],
      ["categorical", stops(palette.categorical)],
    ];
    for (const [roster, colours] of rosters) {
      for (const [vision, matrix] of VISIONS) {
        if (roster === "categorical" && matrix) continue;
        it(`${roster} stays distinguishable under ${vision}`, () => {
          const close: string[] = [];
          for (let i = 0; i < colours.length; i++) {
            for (let j = i + 1; j < colours.length; j++) {
              const d = distance(colours[i], colours[j], matrix);
              if (d < MIN_DISTANCE) close.push(`${i}-${j} ${d.toFixed(3)}`);
            }
          }
          assert.deepEqual(close, []);
        });
      }
    }
  });
}
