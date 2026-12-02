// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Shared validation for URLs that originate from registry data (npm
 * packuments, PyPI `project_urls` / `home_page`, OSV advisory references,
 * successor source URLs) rather than from our own code.
 *
 * Registry-supplied strings must never flow unchecked into evidence
 * `source_url` fields, Markdown links, or the web page: a value like
 * `javascript:alert(1)`, a `data:` URI, or a string containing whitespace
 * or control characters can only be treated as untrusted input. The rule
 * (core-analysis security requirement):
 *
 *   1. reject any input containing whitespace or control characters;
 *   2. parse with `new URL(raw)` — anything unparseable is rejected;
 *   3. accept only the `https:` and `http:` protocols;
 *   4. return the canonical `url.href`, otherwise `undefined`.
 *
 * Pure: uses only the standard `URL` class, so it runs in the browser and
 * in Node unchanged.
 */

/** Any whitespace character or C0/C1 control character. */
const UNSAFE_CHARS = /[\s\u0000-\u001f\u007f-\u009f]/;

/**
 * Validate a registry-supplied URL. Returns the canonical absolute URL
 * string, or `undefined` when the input is not a clean http(s) URL.
 */
export function safeRegistryUrl(raw: string): string | undefined {
  if (raw.length === 0 || UNSAFE_CHARS.test(raw)) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  return url.href;
}
