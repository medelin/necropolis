// SPDX-License-Identifier: AGPL-3.0-only

import type { AuditResult } from '../audit.js';
import type { EvidenceItem, ScoredPackage, State } from '../scoring/scorer.js';

/** Emoji shown next to each state (design: "Markdown report layout"). */
const STATE_EMOJI: Record<State, string> = {
  alive: '⛵',
  adrift: '🌊',
  wreck: '💀',
  unknown: '❓',
};

/** Control characters, including CR, LF, C0, DEL and C1. */
const CONTROL_CHARS = /[\r\n\u0000-\u001f\u007f-\u009f]/g;

/**
 * Escape cell and link-text content for Markdown. Backslashes are escaped
 * FIRST so a name cannot cancel a later escape (a trailing backslash or a
 * backslash before a pipe). Then pipes, square brackets, angle brackets and
 * backticks are backslash-escaped, and every control character (CR LF, lone
 * CR, LF, tabs and the rest) becomes a space so a row cannot be broken.
 */
function cell(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/</g, '\\<')
    .replace(/>/g, '\\>')
    .replace(CONTROL_CHARS, ' ');
}

/**
 * Percent-encode the Markdown-significant characters `( ) [ ] < >` in a
 * URL so a registry-supplied source URL can never break out of the link
 * target (security requirement on registry-supplied URLs).
 */
function mdLinkUrl(url: string): string {
  // encodeURIComponent leaves ( and ) alone, so encode by code point.
  return url.replace(
    /[()<>[\]\\`\s\u0000-\u001f\u007f-\u009f]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'),
  );
}

/**
 * Form of a package name safe for use inside inline code: backticks become
 * apostrophes and newlines and control characters become spaces.
 */
function inlineCode(text: string): string {
  return text.replace(/`/g, "'").replace(CONTROL_CHARS, ' ');
}

/** Trim a full name to the part after the last scope segment, for display. */
function displayName(pkg: ScoredPackage): string {
  return pkg.entry.name;
}

/** State column content: emoji plus lowercase state name. */
function stateCell(pkg: ScoredPackage): string {
  return `${STATE_EMOJI[pkg.state]} ${pkg.state}`;
}

/** Date-only prefix of an ISO timestamp, e.g. "2024-11-01". */
function dateOnly(iso: string | undefined): string {
  if (iso === undefined) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toISOString().slice(0, 10);
}

/**
 * Number of advisories affecting the pinned version, recovered from the
 * scorer's OSV evidence fact ("OSV.dev reports N advisories ..."), falling
 * back to the contamination ring count when no explicit number is found.
 */
function advisoryCount(pkg: ScoredPackage): string {
  if (!pkg.contaminated) return '—';
  for (const item of pkg.evidence) {
    const match = /OSV\.dev reports (\d+) advis/i.exec(item.fact);
    if (match) return `☣ ${match[1]}`;
  }
  if (pkg.ringCount > 0) return `☣ ${pkg.ringCount}`;
  return '☣';
}

/** Short human label for an evidence item, derived from its source URL. */
function sourceLabel(item: EvidenceItem): string {
  const url = item.source_url;
  if (url.startsWith('https://pypi.org/pypi/')) return 'PyPI metadata';
  if (url.startsWith('https://registry.npmjs.org/')) return 'npm registry';
  if (url.startsWith('https://api.osv.dev/v1/vulns/')) {
    const id = url.slice('https://api.osv.dev/v1/vulns/'.length).replace(/\/+$/, '');
    return `OSV advisory ${id}`;
  }
  if (url.startsWith('https://api.osv.dev/')) return 'OSV.dev';
  if (url.startsWith('https://github.com/')) return 'Repository';
  try {
    const parsed = new URL(url);
    return parsed.hostname;
  } catch {
    return 'source';
  }
}

/** Align the count column so the summary table reads cleanly. */
function pad(count: number, width: number): string {
  return String(count).padStart(width, ' ');
}

// ---------------------------------------------------------------------------
// Renderer (Req 8.3–8.4)
// ---------------------------------------------------------------------------

/**
 * Render an audit result as GitHub-compatible Markdown: a summary table,
 * a per-package table, and per-package evidence footnotes. Pure string
 * building — no DOM or Node APIs — so it runs in the browser and in Node.
 */
export function renderMarkdown(result: AuditResult): string {
  const lines: string[] = [];

  // --- Summary table --------------------------------------------------------
  const s = result.summary;
  lines.push('| State     | Count |');
  lines.push('|-----------|-------|');
  lines.push(`| ⛵ Alive  | ${pad(s.alive, 5)} |`);
  lines.push(`| 🌊 Adrift | ${pad(s.adrift, 5)} |`);
  lines.push(`| 💀 Wreck  | ${pad(s.wreck, 5)} |`);
  lines.push(`| ❓ Unknown| ${pad(s.unknown, 5)} |`);
  lines.push(`| ☣ Contaminated | ${pad(s.contaminated, 3)} |`);

  // --- Per-package table ----------------------------------------------------
  if (result.packages.length > 0) {
    lines.push('');
    lines.push('| Package | State | Last Release | Advisories | Epitaph |');
    lines.push('|---------|-------|--------------|------------|---------|');
    for (const pkg of result.packages) {
      lines.push(
        `| ${cell(displayName(pkg))} | ${stateCell(pkg)} | ${dateOnly(pkg.lastPublishedAt)} | ${advisoryCount(pkg)} | ${cell(pkg.epitaph)} |`
      );
    }
  }

  // --- Evidence footnotes -----------------------------------------------------
  if (result.packages.some((pkg) => pkg.evidence.length > 0)) {
    lines.push('');
    lines.push('**Evidence**');
    for (const pkg of result.packages) {
      for (const item of pkg.evidence) {
        lines.push(
          `- \`${inlineCode(pkg.entry.name)}\`: [${cell(sourceLabel(item))}](${mdLinkUrl(item.source_url)}) · observed ${cell(item.observed_at)}`
        );
      }
    }
  }

  return lines.join('\n') + '\n';
}
