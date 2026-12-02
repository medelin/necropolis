// SPDX-License-Identifier: AGPL-3.0-only

import type { ManifestKind } from '@necropolis/core';

export interface ManifestInput {
  text: string;
  kind: ManifestKind;
  /** Name of the selected file, when the input came from the file input. */
  fileName?: string;
}

/** True when `text` parses as a JSON object (not an array, string, number or null). */
function isJsonObject(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/**
 * Decide the manifest kind. A recognised file name wins; otherwise (pasted text or
 * an unrecognised file name) content that parses as a JSON object is `package.json`
 * and everything else is `requirements.txt`.
 */
export function detectKind(fileName: string | undefined, text: string): ManifestKind {
  if (fileName !== undefined) {
    const base = (fileName.split(/[\\/]/).pop() ?? '').toLowerCase();
    if (base === 'package.json' || base.endsWith('.json')) return 'package.json';
    if (base === 'requirements.txt' || base.endsWith('.txt')) return 'requirements.txt';
  }
  return isJsonObject(text) ? 'package.json' : 'requirements.txt';
}

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsText(file);
  });
}

/**
 * Read the manifest from the file input (preferred) or the text area.
 * Returns `undefined` when neither holds any content.
 */
export async function readManifestInput(
  fileInput: HTMLInputElement,
  textArea: HTMLTextAreaElement,
): Promise<ManifestInput | undefined> {
  const file = fileInput.files?.[0];
  if (file) {
    const text = await readFileText(file);
    if (text.trim().length > 0) {
      return { text, kind: detectKind(file.name, text), fileName: file.name };
    }
  }
  const pasted = textArea.value;
  if (pasted.trim().length === 0) return undefined;
  return { text: pasted, kind: detectKind(undefined, pasted) };
}
