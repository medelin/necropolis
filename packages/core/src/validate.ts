// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Runtime validation of `AuditResult` against `audit-schema.json`
 * (draft-07 subset actually used by that schema: type, required,
 * properties, additionalProperties, items, enum, minimum, $ref, and
 * the `uri` / `date-time` formats).
 *
 * The schema is loaded with a dynamic JSON import — the same pattern
 * `successors/lookup.ts` and `sources/fixture-fetch.ts` use — so the
 * module stays environment-neutral (Node, browser, bundlers).
 *
 * A validation failure is a programming-error tripwire (Req 8.5):
 * `audit()` calls this on every result before it resolves, and any
 * non-conforming result throws a descriptive Error naming the exact
 * offending paths.
 */

interface SchemaNode {
  $ref?: string;
  type?: string;
  required?: string[];
  properties?: Record<string, SchemaNode>;
  additionalProperties?: boolean | SchemaNode;
  items?: SchemaNode;
  enum?: unknown[];
  minimum?: number;
  format?: string;
}

interface SchemaDocument {
  $defs?: Record<string, SchemaNode>;
  [k: string]: unknown;
}

let schemaCache: SchemaDocument | null = null;

/** Load (and cache) the audit-result JSON schema. */
async function loadAuditSchema(): Promise<SchemaDocument> {
  if (schemaCache) return schemaCache;
  const url = new URL('./audit-schema.json', import.meta.url);
  const mod = (await import(url.href, { with: { type: 'json' } })) as {
    default: unknown;
  };
  schemaCache = mod.default as SchemaDocument;
  return schemaCache;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number' && Number.isInteger(value)) return 'integer';
  return typeof value;
}

function matchesType(value: unknown, type: string): boolean {
  const actual = typeOf(value);
  if (type === 'number') return actual === 'number' || actual === 'integer';
  return actual === type;
}

/** `format` checks — deliberately light, matching what the data promises. */
function matchesFormat(value: unknown, format: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (format === 'uri') return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  if (format === 'date-time') return !Number.isNaN(Date.parse(value));
  return true;
}

function resolveRef(doc: SchemaDocument, ref: string): SchemaNode {
  // Only internal refs of the form #/$defs/<name> are used by this schema.
  const m = /^#\/\$defs\/(.+)$/.exec(ref);
  if (!m || !(m[1] in (doc.$defs ?? {}))) {
    throw new Error(`Schema error: unresolvable $ref "${ref}"`);
  }
  return doc.$defs![m[1]];
}

/** Validate `value` against `node`, appending `<path>: message` strings. */
function validate(
  value: unknown,
  node: SchemaNode,
  doc: SchemaDocument,
  path: string,
  errors: string[]
): void {
  if (typeof node.$ref === 'string') {
    validate(value, resolveRef(doc, node.$ref), doc, path, errors);
    return;
  }

  if (node.type !== undefined && !matchesType(value, node.type)) {
    errors.push(`${path}: expected ${node.type}, got ${typeOf(value)}`);
    return; // further checks would only produce noise
  }

  if (node.enum !== undefined) {
    const ok = node.enum.some(
      (cand) =>
        typeOf(cand) === typeOf(value) &&
        (typeof value === 'object' && value !== null
          ? JSON.stringify(cand) === JSON.stringify(value)
          : cand === value)
    );
    if (!ok) errors.push(`${path}: value ${JSON.stringify(value)} not in enum`);
  }

  if (node.minimum !== undefined && typeof value === 'number') {
    if (value < node.minimum) {
      errors.push(`${path}: ${value} is less than minimum ${node.minimum}`);
    }
  }

  if (node.format !== undefined && !matchesFormat(value, node.format)) {
    errors.push(`${path}: not a valid ${node.format}`);
  }

  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;

    for (const key of node.required ?? []) {
      if (!(key in record)) errors.push(`${path}: missing required "${key}"`);
    }

    if (node.properties) {
      for (const [key, child] of Object.entries(node.properties)) {
        if (key in record) {
          validate(record[key], child, doc, `${path}/${key}`, errors);
        }
      }
      if (node.additionalProperties === false) {
        for (const key of Object.keys(record)) {
          if (!(key in node.properties)) {
            errors.push(`${path}: unexpected additional property "${key}"`);
          }
        }
      }
    }
  }

  if (Array.isArray(value) && node.items) {
    value.forEach((item, i) =>
      validate(item, node.items!, doc, `${path}/${i}`, errors)
    );
  }
}

/**
 * Validate an `AuditResult` against the JSON schema. Throws a descriptive
 * `Error` listing every non-conformance (paths use JSON-pointer notation
 * rooted at the result object) when the value does not conform; returns
 * silently otherwise. Async because the schema is imported as JSON.
 */
export async function validateAuditResult(result: unknown): Promise<void> {
  const doc = await loadAuditSchema();
  const errors: string[] = [];
  validate(result, doc as SchemaNode, doc, '', errors);
  if (errors.length > 0) {
    throw new Error(
      `AuditResult failed schema validation (https://necropolis.app/schemas/audit-result.json):\n` +
        errors.map((e) => `  ${e}`).join('\n')
    );
  }
}
