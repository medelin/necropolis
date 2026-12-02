// SPDX-License-Identifier: AGPL-3.0-only
// Data shapes of the gate. Type-only module: no runtime code.

import type { EvidenceItem, State, Successor } from '@necropolis/core';
import type { InstallRequest, ParseNote, ParsedCommand } from './parse-command.js';

export type { InstallRequest, ParseNote, ParsedCommand };

export type Verdict = 'allow' | 'block';

export interface PackageCheck {
  request: InstallRequest;
  state: State | 'invalid';
  contaminated: boolean;
  ringCount: 0 | 1 | 2 | 3;
  evidence: EvidenceItem[];
  successor?: Successor;
  blocked: boolean;
}

export interface GateResult {
  verdict: Verdict;
  checks: PackageCheck[];
  notes: ParseNote[];
  internalError?: string;
}
