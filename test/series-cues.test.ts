import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { DrawnSeries } from '../app/viz/series';
import {
  markerEvery,
  markerPath,
  seriesCue,
  seriesCues,
  type Marker,
} from '../app/viz/series-cues';

const entry = (key: string, extra: Partial<DrawnSeries> = {}): DrawnSeries => ({
  key,
  dataKey: `s:${key}`,
  label: key,
  color: '#000',
  picked: false,
  mark: 'line',
  axis: 'left',
  hidden: false,
  ...extra,
});

describe('seriesCue', () => {
  it('keeps the first series a plain line', () => {
    assert.equal(seriesCue(0).dash, undefined);
  });

  it('gives neighbouring series different dashes and markers', () => {
    for (let at = 0; at < 5; at++) {
      assert.notEqual(seriesCue(at).dash, seriesCue(at + 1).dash);
      assert.notEqual(seriesCue(at).marker, seriesCue(at + 1).marker);
    }
  });

  it('repeats after the last cue', () => {
    assert.deepEqual(seriesCue(6), seriesCue(0));
    assert.deepEqual(seriesCue(7), seriesCue(1));
  });
});

describe('seriesCues', () => {
  it('has none for a single series', () => {
    assert.equal(seriesCues([entry('a')]).size, 0);
  });

  it('numbers lines by their place among the series', () => {
    const cues = seriesCues([
      entry('a'),
      entry('b', { mark: 'bar' }),
      entry('c'),
    ]);
    assert.deepEqual(cues.get('a'), seriesCue(0));
    assert.equal(cues.has('b'), false);
    assert.deepEqual(cues.get('c'), seriesCue(2));
  });

  it('does not count series the chart hides', () => {
    const cues = seriesCues([entry('a'), entry('b', { hidden: true })]);
    assert.equal(cues.size, 0);
  });
});

describe('markerPath', () => {
  const markers: Marker[] = [
    'circle',
    'square',
    'triangle',
    'diamond',
    'cross',
    'plus',
  ];

  it('draws a different outline for each marker', () => {
    const paths = markers.map((marker) => markerPath(marker, 10, 10, 4));
    assert.equal(new Set(paths).size, markers.length);
    for (const path of paths) assert.match(path, /^M[\d\s.\-LaZ]+Z$/);
  });

  it('is centred on the point', () => {
    assert.equal(markerPath('square', 10, 20, 2), 'M8 18L12 18L12 22L8 22Z');
  });
});

describe('markerEvery', () => {
  it('marks every point of a short line', () => {
    assert.equal(markerEvery(5), 1);
    assert.equal(markerEvery(8), 1);
  });

  it('thins a long line to about eight markers', () => {
    assert.equal(markerEvery(80), 10);
    assert.equal(markerEvery(81), 11);
  });
});
