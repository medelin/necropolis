// SPDX-License-Identifier: AGPL-3.0-only
// Copy of packages/gate/src/validate-name.ts (design: no shared package; same rules as the gate).

export interface ParseNote {
  text: string;
}

export interface ValidationResult {
  ok: boolean;
  /** PEP 503 name for pypi, the lowercase npm name otherwise. Set only when ok. */
  normalizedName?: string;
  note?: ParseNote;
}

const NPM_MAX_LENGTH = 214;
const MAX_NOTE_NAME = 200;

const PYPI_NORMALISED = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const NPM_PART = /^[a-z0-9][a-z0-9._-]*$/;
// PEP 440 public version, exact release only (no specifier, no wildcard).
const PEP440 =
  /^(?:\d+!)?\d+(?:\.\d+)*(?:(?:a|b|rc)\d+)?(?:\.post\d+)?(?:\.dev\d+)?(?:\+[a-z0-9]+(?:[._-][a-z0-9]+)*)?$/i;
// Strict semver 2.0.0: no leading zeros, no range operator, no dist-tag.
const SEMVER =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function plain(text: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return clean.length > MAX_NOTE_NAME ? clean.slice(0, MAX_NOTE_NAME) + '...' : clean;
}

function rejected(ecosystem: 'pypi' | 'npm', name: string): ValidationResult {
  return { ok: false, note: { text: `invalid ${ecosystem} package name not checked: ${plain(name)}` } };
}

/** PEP 503 normalisation, then the PEP 508 name check. */
export function validatePypiName(name: string): ValidationResult {
  const normalised = name.toLowerCase().replace(/[-_.]+/g, '-');
  if (!PYPI_NORMALISED.test(normalised)) return rejected('pypi', name);
  return { ok: true, normalizedName: normalised };
}

/** npm rules: lowercase, URL-safe, optional @scope/, at most 214 characters in total. */
export function validateNpmName(name: string): ValidationResult {
  if (name.length === 0 || name.length > NPM_MAX_LENGTH) return rejected('npm', name);
  if (name !== name.toLowerCase()) return rejected('npm', name);

  let parts: string[];
  if (name.startsWith('@')) {
    const slash = name.indexOf('/');
    if (slash < 0) return rejected('npm', name);
    parts = [name.slice(1, slash), name.slice(slash + 1)];
  } else {
    parts = [name];
  }
  for (const part of parts) {
    if (!NPM_PART.test(part)) return rejected('npm', name);
  }
  return { ok: true, normalizedName: name };
}

/** Keep only an exact version of the ecosystem. Anything else is discarded with a Note. */
export function validateVersion(
  ecosystem: 'pypi' | 'npm',
  version: string | undefined,
): { version?: string; note?: ParseNote } {
  if (version === undefined) return {};
  const exact = ecosystem === 'pypi' ? PEP440.test(version) : SEMVER.test(version);
  if (exact) return { version };
  return {
    note: {
      text: `version "${plain(version)}" is not an exact ${ecosystem} version; package checked by name only`,
    },
  };
}
