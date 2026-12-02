// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { config } from '@necropolis/core';

describe('web workspace smoke test', () => {
  it('resolves @necropolis/core and reads the shared config', () => {
    expect(config.ADRIFT_MONTHS).toBe(24);
  });
});
