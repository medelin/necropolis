// SPDX-License-Identifier: AGPL-3.0-only

/** Test data for the geometry tests: packages and an audit result shaped like the deployed sample. */
import type { AuditResult, ScoredPackage, State } from '@necropolis/core';

const RINGS = (n: number): 0 | 1 | 2 | 3 => (n === 0 ? 0 : n <= 2 ? 1 : n <= 5 ? 2 : 3);

export function pkg(name: string, state: State, advisories = 0): ScoredPackage {
  return {
    entry: { name, ecosystem: 'pypi' },
    state,
    contaminated: advisories > 0,
    ringCount: RINGS(advisories),
    advisoryCount: advisories,
    lastPublishedAt: state === 'unknown' ? undefined : '2020-01-01T00:00:00Z',
    ...(state === 'wreck' ? { wreckReason: 'deprecated' as const } : {}),
    evidence: [],
    epitaph: '',
  } as ScoredPackage;
}

export function result(packages: ScoredPackage[]): AuditResult {
  const summary = { alive: 0, adrift: 0, wreck: 0, unknown: 0, contaminated: 0 };
  for (const p of packages) {
    summary[p.state]++;
    if (p.contaminated) summary.contaminated++;
  }
  return { summary, packages, warnings: [] };
}

/** The shape of the deployed sample: 16 in formation (10 contaminated), 2 adrift, 12 wrecks (4 contaminated). */
export function sampleLike(): AuditResult {
  const list: ScoredPackage[] = [];
  const adv = [1, 2, 4, 8, 16, 3, 6, 22, 5, 10];
  for (let i = 0; i < 16; i++) list.push(pkg(`alive-${i}`, 'alive', i < 10 ? adv[i] : 0));
  for (let i = 0; i < 2; i++) list.push(pkg(`adrift-${i}`, 'adrift'));
  for (let i = 0; i < 12; i++) list.push(pkg(`wreck-${i}`, 'wreck', i < 4 ? adv[i + 3] : 0));
  return result(list);
}
