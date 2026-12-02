// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Public entry point of the Necropolis core engine.
 *
 * Hosts (web, mcp, gate) import from here only; everything else under
 * src/ is internal. Re-export the audit pipeline, the shared config,
 * the Markdown renderer, and the types hosts need to call them.
 */

// --- Audit pipeline ---------------------------------------------------------
export { audit } from './audit.js';
export type { AuditResult, AuditSummary, ManifestKind } from './audit.js';

// --- Single-package check ----------------------------------------------------
export { checkPackage } from './check-package.js';
export type { CheckPackageResult } from './check-package.js';

// --- Host helpers (browser and Node hosts) -----------------------------------
export { safeRegistryUrl } from './sources/safe-url.js';
export { makeFixtureFetch, FixtureNotFoundError } from './sources/fixture-fetch.js';
export type { FixtureLoader } from './sources/fixture-fetch.js';
export { successorsFromJson, loadSuccessors } from './successors/lookup.js';

// --- Configuration ----------------------------------------------------------
export { config } from './config.js';

// --- Report ------------------------------------------------------------------
export { renderMarkdown } from './report/markdown.js';

// --- Host-injected dependency types -----------------------------------------
export type {
  FetchFn,
  Clock,
  Cache,
  CoreDeps,
  RegistryData,
} from './sources/types.js';

// --- Manifest parsing types ---------------------------------------------------
export type {
  Entry,
  ParseWarning,
  ParseResult,
  Ecosystem,
} from './parsers/types.js';

// --- Scoring types --------------------------------------------------------------
export type {
  State,
  EvidenceItem,
  ScoredPackage,
  Successor,
} from './scoring/scorer.js';
