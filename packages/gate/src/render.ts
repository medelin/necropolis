// SPDX-License-Identifier: AGPL-3.0-only
// Plain-text rendering of a gate result: block message, allow notes, JSON.
// Pure string code. Registry text is stripped of control characters and each
// printed line is capped. The word "dead" is never generated here.

import { safeRegistryUrl } from '@necropolis/core';
import type { EvidenceItem } from '@necropolis/core';
import type { GateResult, PackageCheck } from './types.js';

const MAX_LINE_LENGTH = 300;
const LINK_WITHHELD = '(link withheld)';

function plainText(text: string): string {
  const noControl = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return noControl.length > MAX_LINE_LENGTH
    ? noControl.slice(0, MAX_LINE_LENGTH) + '…'
    : noControl;
}

/**
 * Print a URL only when it is a clean http(s) URL. Core already filters registry
 * URLs, but the gate does not rely on that: anything else prints `(link withheld)`.
 */
function link(url: string): string {
  const safe = typeof url === 'string' ? safeRegistryUrl(url) : undefined;
  return safe ?? LINK_WITHHELD;
}

function packageLabel(check: PackageCheck): string {
  const { name, version } = check.request;
  return version !== undefined ? `${name}@${version}` : name;
}

/** The Core result carries no wreck reason; it is read back from the evidence facts the scorer wrote. */
function signalFact(evidence: EvidenceItem[]): string | undefined {
  for (const item of evidence) {
    if (item.fact.startsWith('Explicit registry signal: ')) {
      return item.fact.slice('Explicit registry signal: '.length);
    }
  }
  return undefined;
}

function detailOf(signal: string, prefix: RegExp): string | undefined {
  const rest = signal.replace(prefix, '');
  if (!rest.startsWith(': ')) return undefined;
  const detail = rest.slice(2).replace(/\.$/, '');
  return detail.length > 0 ? detail : undefined;
}

function silentSinceYear(evidence: EvidenceItem[]): string | undefined {
  for (const item of evidence) {
    const m = /(?:Last release |published )(\d{4})-\d{2}/.exec(item.fact);
    if (m) return m[1];
  }
  return undefined;
}

function stateLabel(check: PackageCheck): string {
  if (check.state === 'wreck') {
    const signal = signalFact(check.evidence);
    if (signal !== undefined) {
      if (signal.startsWith('npm deprecation signal')) {
        const detail = detailOf(signal, /^npm deprecation signal/);
        return detail !== undefined ? `wreck — deprecated: ${detail}` : 'wreck — deprecated';
      }
      if (signal.startsWith('PyPI yanked signal')) {
        const detail = detailOf(signal, /^PyPI yanked signal for pinned [^:]*/);
        return detail !== undefined ? `wreck — yanked from orbit: ${detail}` : 'wreck — yanked from orbit';
      }
      if (signal.startsWith('PyPI classifier')) return 'wreck — registry classified inactive';
    }
    return 'wreck — presumed lost';
  }
  if (check.state === 'unknown') return 'unknown — no signal';
  if (check.state === 'invalid') return 'invalid — name rejected';
  // alive or adrift, blocked only by contamination.
  const year = check.state === 'adrift' ? silentSinceYear(check.evidence) : undefined;
  return year !== undefined ? `adrift — silent since ${year}, contaminated` : `${check.state} — contaminated`;
}

function advisoryIds(evidence: EvidenceItem[]): string[] {
  for (const item of evidence) {
    const m = /^OSV\.dev reports \d+ advisories for .*?: (.+)\.$/.exec(item.fact);
    if (m && m[1] !== undefined) {
      return m[1].split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    }
  }
  return [];
}

function rings(count: number): string {
  return '●'.repeat(count) + '○'.repeat(Math.max(0, 3 - count));
}

function checkLines(check: PackageCheck): string[] {
  const lines: string[] = [`necropolis: blocked ${packageLabel(check)} — ${stateLabel(check)}`, ''];
  for (const item of check.evidence) {
    lines.push(`  ${item.fact}`);
    lines.push(`    source: ${link(item.source_url)} · observed ${item.observed_at}`);
  }
  if (check.contaminated) {
    const ids = advisoryIds(check.evidence);
    const head =
      ids.length > 0
        ? `contaminated: ${ids.length} advisories (${rings(check.ringCount)} ring ${check.ringCount}) — ${ids.join(', ')}`
        : `contaminated: advisories reported (${rings(check.ringCount)} ring ${check.ringCount})`;
    lines.push(`  ${head}`);
  }
  if (check.successor) {
    lines.push(`  successor: ${check.successor.name} — suggested, see ${link(check.successor.source_url)}`);
  }
  return lines;
}

/** Block message for stderr (Req 5.1 to 5.8). One block per blocked package. */
export function renderBlockMessage(result: GateResult): string {
  const blocked = result.checks.filter((c) => c.blocked);
  if (blocked.length === 0) return '';

  const lines: string[] = [];
  blocked.forEach((check, i) => {
    if (i > 0) lines.push('');
    lines.push(...checkLines(check));
  });

  lines.push('');
  const withSuccessor = blocked.filter((c) => c.successor !== undefined);
  const without = blocked.filter((c) => c.successor === undefined);
  for (const check of withSuccessor) {
    lines.push(`Install ${check.successor?.name ?? ''} instead.`);
  }
  if (without.length > 0) {
    const names = without.map((c) => `"${packageLabel(c)}"`).join(', ');
    lines.push(`Leave ${names} uninstalled. Tell the user the evidence above and propose`);
    lines.push('that the user choose an alternative before anything is installed.');
  }

  return lines.map(plainText).join('\n');
}

/** Notes for an allowed command (Req 5.11). Empty string when there is nothing to say. */
export function renderAllowNotes(result: GateResult): string {
  if (result.notes.length === 0) return '';
  const lines = ['necropolis: allow — notes:', ...result.notes.map((n) => `  - ${n.text}`)];
  return lines.map(plainText).join('\n');
}

/** The GateResult serialised (Req 5.9). URLs that fail the http(s) check become `(link withheld)`. */
export function renderJson(result: GateResult): string {
  const withheld: GateResult = {
    ...result,
    checks: result.checks.map((check) => {
      const out: PackageCheck = {
        ...check,
        evidence: check.evidence.map((e) => ({ ...e, source_url: link(e.source_url) })),
      };
      if (check.successor) out.successor = { ...check.successor, source_url: link(check.successor.source_url) };
      return out;
    }),
  };
  return JSON.stringify(withheld, null, 2);
}
