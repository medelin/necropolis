// SPDX-License-Identifier: AGPL-3.0-only
// Maps failures to MCP tool error results. The server never throws out of a handler.

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const MAX_LINE_LENGTH = 300;

/** Strip control characters and cap the length (same rule as the gate's plainText). */
export function plainText(text: string): string {
  // eslint-disable-next-line no-control-regex
  const noControl = text.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return noControl.length > MAX_LINE_LENGTH ? noControl.slice(0, MAX_LINE_LENGTH) + '…' : noControl;
}

export function toolError(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: plainText(message) }] };
}

export function errorFrom(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return toolError(`internal error: ${message}`);
}
