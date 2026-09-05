import { describe, expect, it } from 'vitest';

import {
  clamp01,
  completability,
  monthToX,
  round2,
  sampleSeries,
  toAreaPath,
  toPolyline,
  valueToY,
  windowSurvival,
  type PlotBox,
} from './curve';

const BOX: PlotBox = { x: 40, y: 10, width: 600, height: 180 };

/** Three principals, one supporting player whose window shuts first. */
const CLOSES = [14, 30, 46, 58] as const;

describe('clamp01 / round2', () => {
  it('clamps both ends', () => {
    expect(clamp01(-3)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(9)).toBe(1);
  });

  it('rounds to two places so path data carries no float noise', () => {
    expect(round2(1 / 3)).toBe(0.33);
    expect(round2(123.456)).toBe(123.46);
  });
});

describe('windowSurvival', () => {
  it('is 1 today and 0 at and after the close', () => {
    expect(windowSurvival(0, 24)).toBe(1);
    expect(windowSurvival(24, 24)).toBe(0);
    expect(windowSurvival(400, 24)).toBe(0);
  });

  it('treats an already-closed window as closed', () => {
    expect(windowSurvival(0, 0)).toBe(0);
    expect(windowSurvival(5, -2)).toBe(0);
  });

  it('decays monotonically', () => {
    let previous = windowSurvival(0, 36);
    for (let m = 1; m <= 36; m += 1) {
      const next = windowSurvival(m, 36);
      expect(next).toBeLessThanOrEqual(previous);
      previous = next;
    }
  });
});

describe('completability', () => {
  it('starts at fully completable', () => {
    expect(completability(0, CLOSES, 0)).toBe(1);
  });

  it('collapses to zero once the first window shuts', () => {
    expect(completability(14, CLOSES, 0)).toBe(0);
  });

  it('accepting a missing signature survives the first closure', () => {
    expect(completability(14, CLOSES, 1)).toBeGreaterThan(0);
    expect(completability(14, CLOSES, 1)).toBeGreaterThan(completability(14, CLOSES, 0));
  });

  it('is monotone in allowMissing at every sampled month', () => {
    for (let m = 0; m <= 60; m += 3) {
      const strict = completability(m, CLOSES, 0);
      const loose = completability(m, CLOSES, 1);
      expect(loose).toBeGreaterThanOrEqual(strict);
    }
  });

  it('never leaves [0,1]', () => {
    for (let m = 0; m <= 60; m += 1) {
      const v = completability(m, CLOSES, 1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('allowing every member to be missing is vacuously complete', () => {
    expect(completability(50, CLOSES, CLOSES.length)).toBe(1);
  });
});

describe('sampleSeries', () => {
  it('samples both endpoints and returns steps + 1 values', () => {
    const series = sampleSeries(CLOSES, 0, 60, 60);
    expect(series).toHaveLength(61);
    expect(series[0]).toBe(1);
    expect(series[60]).toBe(0);
  });

  it('is non-increasing', () => {
    const series = sampleSeries(CLOSES, 1, 60, 30);
    for (let i = 1; i < series.length; i += 1) {
      expect(series[i]).toBeLessThanOrEqual(series[i - 1]);
    }
  });
});

describe('geometry', () => {
  it('maps months across the plot box', () => {
    expect(monthToX(0, 60, BOX)).toBe(40);
    expect(monthToX(60, 60, BOX)).toBe(640);
    expect(monthToX(30, 60, BOX)).toBe(340);
  });

  it('inverts the value axis', () => {
    expect(valueToY(1, BOX)).toBe(10);
    expect(valueToY(0, BOX)).toBe(190);
  });

  it('emits rounded polyline points at both edges', () => {
    const points = toPolyline([1, 0.5, 0], BOX).split(' ');
    expect(points).toHaveLength(3);
    expect(points[0]).toBe('40,10');
    expect(points[2]).toBe('640,190');
    for (const point of points) {
      expect(point).toMatch(/^-?\d+(\.\d{1,2})?,-?\d+(\.\d{1,2})?$/);
    }
  });

  it('closes the area path against the baseline', () => {
    const path = toAreaPath([1, 0], BOX);
    expect(path.startsWith('M 40,190 L 40,10')).toBe(true);
    expect(path.endsWith('L 640,190 Z')).toBe(true);
  });

  it('handles empty input without emitting broken markup', () => {
    expect(toPolyline([], BOX)).toBe('');
    expect(toAreaPath([], BOX)).toBe('');
  });
});
