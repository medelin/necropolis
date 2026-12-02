// SPDX-License-Identifier: AGPL-3.0-only

import type { Clock } from '@necropolis/core';

/** System clock: epoch milliseconds from `Date.now()`. */
export const systemClock: Clock = {
  now: () => Date.now(),
};
