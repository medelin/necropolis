// SPDX-License-Identifier: AGPL-3.0-only

import type { Entry, ParseWarning, ParseResult } from './parsers/types.js';
import { parseRequirements } from './parsers/requirements.js';
import { parsePackageJson } from './parsers/package-json.js';
import type { CoreDeps } from './sources/types.js';
import { fetchOsvDataDetailed } from './sources/osv.js';
import type { ScoredPackage, Successor } from './scoring/scorer.js';
import { makeClientDeps, lookupRegistry, scoreEntry } from './registry-lookup.js';
import { loadSuccessors } from './successors/lookup.js';
import { validateAuditResult } from './validate.js';

export interface AuditSummary {
  alive: number;
  adrift: number;
  wreck: number;
  unknown: number;
  contaminated: number;
}

export interface AuditResult {
  summary: AuditSummary;
  packages: ScoredPackage[];
  warnings: string[];
}

/** Maximum number of packages processed per manifest (Req 7.8). */
const MAX_PACKAGES = 150;

/** The manifest kinds accepted by `audit()`. */
export type ManifestKind = 'requirements.txt' | 'package.json';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Format a parse warning as a single message string, reason included. */
function formatParseWarning(w: ParseWarning): string {
  const where = w.lineNumber > 0 ? `line ${w.lineNumber}: ` : '';
  const content = w.line.length > 0 ? ` — "${w.line}"` : '';
  return `${where}${w.reason}${content}`;
}

// ---------------------------------------------------------------------------
// Audit function (Req 8.1–8.2, 8.6, 7.1–7.8)
// ---------------------------------------------------------------------------

/**
 * Audit a manifest: parse it, fetch registry and OSV data for every direct
 * dependency (at most 6 concurrent requests), score each package, and return
 * a structured result with summary counts, scored packages, and warnings.
 */
export async function audit(
  manifestText: string,
  kind: ManifestKind,
  deps: CoreDeps
): Promise<AuditResult> {
  if (kind !== 'requirements.txt' && kind !== 'package.json') {
    throw new Error(`Unknown manifest kind: ${String(kind)}`);
  }

  // --- Parse ---------------------------------------------------------------
  const parsed: ParseResult =
    kind === 'requirements.txt'
      ? parseRequirements(manifestText)
      : parsePackageJson(manifestText);

  const emptySummary: AuditSummary = {
    alive: 0,
    adrift: 0,
    wreck: 0,
    unknown: 0,
    contaminated: 0,
  };

  // A truly empty manifest (or one containing nothing recognisable and no
  // warnings, e.g. comments only): empty packages, empty warnings (Req 8.6).
  // An unparseable package.json yields zero entries but one warning and
  // therefore falls through to the normal flow below.
  if (parsed.entries.length === 0 && parsed.warnings.length === 0) {
    const empty: AuditResult = {
      summary: emptySummary,
      packages: [],
      warnings: [],
    };
    await validateAuditResult(empty);
    return empty;
  }

  const warnings: string[] = parsed.warnings.map(formatParseWarning);

  // --- 150-package cap (Req 7.8) --------------------------------------------
  let entries: Entry[] = parsed.entries;
  if (entries.length > MAX_PACKAGES) {
    const omitted = entries.length - MAX_PACKAGES;
    entries = entries.slice(0, MAX_PACKAGES);
    warnings.push(`Omitted ${omitted} packages (limit ${MAX_PACKAGES})`);
  }

  // --- Fetch wiring: fixture override, per-request timeout, 6-slot limiter -
  const clientDeps: CoreDeps = makeClientDeps(deps);

  // --- Fetch all data concurrently (the limiter caps real concurrency) ------
  const [successors, osv, ...lookups] = await Promise.all([
    loadSuccessors(deps.successors) as Promise<Map<string, Successor>>,
    fetchOsvDataDetailed(entries, clientDeps),
    ...entries.map((entry) => lookupRegistry(entry, clientDeps)),
  ]);

  // --- Score ----------------------------------------------------------------
  const packages: ScoredPackage[] = entries.map((entry, i) =>
    scoreEntry(entry, lookups[i], osv, successors, clientDeps)
  );

  // --- Summary ---------------------------------------------------------------
  const summary: AuditSummary = { ...emptySummary };
  for (const pkg of packages) {
    summary[pkg.state] += 1;
    if (pkg.contaminated) summary.contaminated += 1;
  }

  const result: AuditResult = { summary, packages, warnings };
  await validateAuditResult(result);
  return result;
}
