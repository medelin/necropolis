// SPDX-License-Identifier: AGPL-3.0-only
// Minimal typing for the test-only use of jsdom in sample.test.ts.
declare module 'jsdom' {
  export class JSDOM {
    constructor(html?: string, options?: { url?: string });
    window: Window & typeof globalThis;
  }
}
