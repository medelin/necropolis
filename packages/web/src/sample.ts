// SPDX-License-Identifier: AGPL-3.0-only

import { audit } from '@necropolis/core';
import type { AuditResult } from '@necropolis/core';
import requirementsText from '../../../fixtures/sample-requirements.txt?raw';
import packageJsonText from '../../../fixtures/sample-package.json?raw';
import { sampleDeps } from './modes';

/** Audit both bundled sample manifests and merge them into one result. */
export async function runSample(): Promise<AuditResult> {
  const deps = sampleDeps();
  const [py, js] = await Promise.all([
    audit(requirementsText, 'requirements.txt', deps),
    audit(packageJsonText, 'package.json', deps),
  ]);
  return {
    summary: {
      alive: py.summary.alive + js.summary.alive,
      adrift: py.summary.adrift + js.summary.adrift,
      wreck: py.summary.wreck + js.summary.wreck,
      unknown: py.summary.unknown + js.summary.unknown,
      contaminated: py.summary.contaminated + js.summary.contaminated,
    },
    packages: [...py.packages, ...js.packages],
    warnings: [...py.warnings, ...js.warnings],
  };
}
