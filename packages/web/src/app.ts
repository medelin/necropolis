// SPDX-License-Identifier: AGPL-3.0-only

import { audit } from '@necropolis/core';
import type { AuditResult, CoreDeps } from '@necropolis/core';
import { el } from './dom';
import { readManifestInput } from './input';
import { SAMPLE_CAPTURED_AT, liveDeps } from './modes';
import { runSample } from './sample';
import { buildScene } from './scene/scene';
import type { LayoutVariant } from './scene/layout';
import { renderTable } from './table/table';

export interface AppOptions {
  /** Builds the live-mode dependencies. Defaults to `liveDeps` (global fetch). */
  live?: () => CoreDeps;
  /** Produces the sample result. Defaults to the bundled sample. */
  sample?: () => Promise<AuditResult>;
}

export interface AppHandle {
  /** Resolves when no sample or live scan is running. */
  whenIdle(): Promise<void>;
}

/** Mount the application into the given root element. */
export function mountApp(root: HTMLElement, options: AppOptions = {}): AppHandle {
  const makeLiveDeps = options.live ?? liveDeps;
  const getSample = options.sample ?? runSample;
  root.dataset.mounted = 'true';

  // --- Input controls ---------------------------------------------------------
  const fileInput = el('input', {
    type: 'file',
    id: 'manifest-file',
    accept: '.txt,.json,requirements.txt,package.json',
  });
  const fileLabel = el('label', { for: 'manifest-file' }, 'Manifest file (requirements.txt or package.json)');
  const textArea = el('textarea', {
    id: 'manifest-text',
    rows: '6',
    cols: '60',
    spellcheck: 'false',
  });
  const textLabel = el('label', { for: 'manifest-text' }, 'Or paste a manifest');
  const scanButton = el('button', { type: 'button', id: 'scan' }, 'Scan the orbit');
  const sampleLink = el('a', { href: '#sample', id: 'try-sample' }, 'Try the ghost fleet sample');

  // --- Output regions ---------------------------------------------------------
  const scanStatus = el('p', { id: 'scan-status', role: 'status' });
  const inputMessage = el('p', { id: 'input-message', role: 'alert' });
  const captureDate = el('p', { id: 'capture-date', 'aria-live': 'polite' });
  const notice = el('p', { id: 'sample-notice', role: 'status' });
  const warningsRegion = el('section', { id: 'warnings-region', 'aria-label': 'Warnings' });
  const warnings = el('ul', { id: 'warnings' });
  warningsRegion.appendChild(warnings);
  const view = el('div', { id: 'view' });

  let running: Promise<void> = Promise.resolve();

  const sceneHost = el('div', { id: 'scene' });
  const narrowQuery: MediaQueryList | undefined =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 640px)')
      : undefined;
  let shown: AuditResult | undefined;

  function variant(): LayoutVariant {
    return narrowQuery?.matches ? 'narrow' : 'wide';
  }

  function renderScene(): void {
    if (shown) sceneHost.replaceChildren(buildScene(shown, variant()));
  }

  // Re-render the scene from the same result when the viewport class changes; no new audit.
  narrowQuery?.addEventListener?.('change', renderScene);

  function showResult(result: AuditResult): void {
    shown = result;
    warnings.replaceChildren(...result.warnings.map((w) => el('li', {}, w)));
    renderScene();
    view.replaceChildren(sceneHost, renderTable(result));
  }

  function clearMessages(): void {
    inputMessage.textContent = '';
    notice.textContent = '';
    captureDate.textContent = '';
  }

  async function showSample(): Promise<void> {
    clearMessages();
    captureDate.textContent = 'Reading the sample fleet…';
    let result: AuditResult;
    try {
      result = await getSample();
    } catch (err) {
      console.error('Necropolis: the sample could not be read.', err);
      captureDate.textContent = 'The sample could not be read.';
      return;
    }
    captureDate.textContent = `Sample mode. Captured ${SAMPLE_CAPTURED_AT.slice(0, 10)}; no network requests are made.`;
    showResult(result);
  }

  async function scanLive(): Promise<void> {
    clearMessages();
    let input;
    try {
      input = await readManifestInput(fileInput, textArea);
    } catch (err) {
      console.error('Necropolis: the selected file could not be read.', err);
      inputMessage.textContent = 'The selected file could not be read.';
      return;
    }
    if (!input) {
      inputMessage.textContent = 'Give the orbit a manifest: choose a requirements.txt or package.json file, or paste one.';
      return;
    }

    scanButton.disabled = true;
    scanStatus.textContent = 'Scanning the orbit…';
    try {
      const result = await audit(input.text, input.kind, makeLiveDeps());
      showResult(result);
      const everyUnknown =
        result.packages.length > 0 && result.packages.every((p) => p.state === 'unknown');
      if (everyUnknown) {
        notice.textContent =
          'No registry answered, so every package shows no signal. Check your connection, or try the ghost fleet sample.';
      }
    } catch (err) {
      console.error('Necropolis: the scan could not be completed.', err);
      inputMessage.textContent = 'The scan could not be completed.';
    } finally {
      scanStatus.textContent = '';
      scanButton.disabled = false;
    }
  }

  sampleLink.addEventListener('click', (event) => {
    event.preventDefault();
    startSample();
  });
  scanButton.addEventListener('click', () => {
    if (scanButton.disabled) return;
    running = scanLive();
  });

  // The single entry point for the sample scan: link click, first load and `hashchange`.
  // A sample scan already in flight is reused, so no duplicate scan starts.
  let sampleInFlight = false;
  function startSample(): void {
    if (sampleInFlight) return;
    sampleInFlight = true;
    running = showSample().finally(() => {
      sampleInFlight = false;
    });
  }
  function startFromHash(): void {
    if (window.location.hash === '#sample') startSample();
  }
  window.addEventListener('hashchange', startFromHash);

  const intro = el('p');
  intro.appendChild(sampleLink);
  const controls = el('div', { id: 'controls' });
  controls.append(fileLabel, fileInput, textLabel, textArea, scanButton);
  root.append(
    intro,
    controls,
    scanStatus,
    inputMessage,
    captureDate,
    notice,
    warningsRegion,
    view,
  );

  startFromHash();
  return { whenIdle: () => running };
}
