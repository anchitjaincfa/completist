import { defineConfig } from 'vitest/config';

/**
 * TZ is pinned to a NON-HOUR offset (+05:45). Every test run is therefore also
 * a timezone test, which is strictly better than a TZ matrix and costs one
 * runner instead of two: a Date-based date bug that survives UTC and survives
 * a whole-hour offset does not survive Kathmandu.
 *
 * Assigned here so forked workers inherit it through process.env, and declared
 * again under `test.env` for any worker that does not inherit.
 */
process.env.TZ = 'Asia/Kathmandu';

export default defineConfig({
  test: {
    environment: 'node',
    env: { TZ: 'Asia/Kathmandu' },
    include: ['src/**/*.test.ts'],
  },
});
