// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { safeRegistryUrl } from "./safe-url.js";

describe("safeRegistryUrl", () => {
  it.each([
    ["javascript:alert(1)"],
    ["JavaScript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["ftp://example.com/repo"],
    ["file:///etc/passwd"],
    ["//example.com/repo"],
    ["git+https://github.com/o/r.git"],
    ["git://github.com/o/r.git"],
    ["github.com/o/r"],
    [""],
  ])("rejects %j", (raw) => {
    expect(safeRegistryUrl(raw)).toBeUndefined();
  });

  it.each([
    ["https://example.com/a b"],
    ["https://example.com/a\tb"],
    ["https://example.com/a\nb"],
    ["https://example.com/a\rb"],
    [" https://example.com/"],
    ["https://example.com/ "],
    ["https://example.com/\u0000"],
    ["https://example.com/\u007f"],
    ["https://example.com/\u0085"],
  ])("rejects whitespace/control characters in %j", (raw) => {
    expect(safeRegistryUrl(raw)).toBeUndefined();
  });

  it("accepts ordinary https and http URLs and returns the canonical href", () => {
    expect(safeRegistryUrl("https://github.com/psf/requests")).toBe(
      "https://github.com/psf/requests"
    );
    expect(safeRegistryUrl("http://www.pycrypto.org/")).toBe(
      "http://www.pycrypto.org/"
    );
    expect(safeRegistryUrl("HTTPS://Example.COM")).toBe("https://example.com/");
  });

  it("property: any defined result is an http(s) URL without unsafe characters", () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const out = safeRegistryUrl(raw);
        if (out === undefined) return true;
        return /^https?:\/\//.test(out) && !/[\s\u0000-\u001f\u007f-\u009f]/.test(out);
      })
    );
  });
});
