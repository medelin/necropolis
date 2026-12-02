// SPDX-License-Identifier: AGPL-3.0-only

import { audit } from '@necropolis/core';
import type { AuditResult, CoreDeps } from '@necropolis/core';
import { el } from './dom';
import { EXPLAINER_ID, buildExplainer } from './explainer';
import { readManifestInput } from './input';
import { copyReport } from './report';
import { createMotionControl } from './motion';
import { playScanLine } from './scene/scanline';
import { SAMPLE_CAPTURED_AT, liveDeps } from './modes';
import { runSample } from './sample';
import { mountSoundToggle } from './sound';
import { openShipsLog } from './shipslog';
import { buildScene } from './scene/scene';
import { labelScaleFor } from './scene/layout';
import type { LayoutVariant } from './scene/layout';
import { createSummaryRegion } from './summary';
import { renderTable } from './table/table';
import { createViewToggle } from './view';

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

/** `localStorage`, or a storage that throws when the browser denies access (the toggle tolerates it). */
function safeLocalStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  try {
    return window.localStorage;
  } catch {
    return {
      getItem: () => null,
      setItem: () => {
        throw new Error('storage unavailable');
      },
    };
  }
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
    rows: '4',
    spellcheck: 'false',
  });
  const textLabel = el('label', { for: 'manifest-text' }, 'Or paste a manifest');
  const scanButton = el('button', { type: 'button', id: 'scan' }, 'Scan the orbit');
  const copyButton = el('button', { type: 'button', id: 'copy-report' }, 'Copy report');
  copyButton.disabled = true;
  const reportStatus = el('p', { id: 'report-status', role: 'status' });
  const summary = createSummaryRegion(root.ownerDocument);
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
  const sceneView = el('section', { id: 'scene-view', 'aria-label': 'Scene' });
  const manifestView = el('section', { id: 'manifest-view', 'aria-label': 'Manifest', tabindex: '-1' });
  view.append(sceneView, manifestView);
  const toggle = createViewToggle(sceneView, manifestView);

  let running: Promise<void> = Promise.resolve();

  const sceneHost = el('div', { id: 'scene' });
  const narrowQuery: MediaQueryList | undefined =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 640px)')
      : undefined;
  let shown: AuditResult | undefined;
  let renderedScale = 1;

  function variant(): LayoutVariant {
    return narrowQuery?.matches ? 'narrow' : 'wide';
  }

  /** Rendered width of the scene in CSS px; the window width when the scene is hidden or not laid out. */
  function containerWidth(): number {
    return sceneHost.clientWidth || window.innerWidth;
  }

  function renderScene(): void {
    if (!shown) return;
    const v = variant();
    // Label size follows the rendered scale, so labels stay at 13 CSS px or more (Requirement 7.14).
    const k = labelScaleFor(containerWidth(), v);
    renderedScale = k;
    sceneHost.replaceChildren(buildScene(shown, v, openShipsLog, k));
  }

  // Re-render from the same result when a resize changes the label factor; no new audit.
  window.addEventListener('resize', () => {
    if (shown && labelScaleFor(containerWidth(), variant()) !== renderedScale) renderScene();
  });

  // Re-render the scene from the same result when the viewport class changes; no new audit.
  narrowQuery?.addEventListener?.('change', renderScene);

  function showResult(result: AuditResult): void {
    shown = result;
    copyButton.disabled = false;
    reportStatus.textContent = '';
    warnings.replaceChildren(...result.warnings.map((w) => el('li', {}, w)));
    summary.update(result);
    sceneView.replaceChildren(sceneHost); // attached first, so the render can read the container width
    renderScene();
    const sceneSvg = sceneHost.querySelector('svg');
    if (sceneSvg) playScanLine(sceneSvg, root.ownerDocument);
    manifestView.replaceChildren(renderTable(result, openShipsLog));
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
  copyButton.addEventListener('click', () => {
    const current = shown;
    if (!current || copyButton.disabled) return;
    reportStatus.textContent = '';
    void copyReport(current).then((outcome) => {
      if (outcome === 'copied') reportStatus.textContent = 'Report copied to the clipboard.';
    });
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
  // One visual group: the sample link, then the paste label above its text area.
  const controls = el('div', { id: 'controls', class: 'input-panel' });
  controls.append(intro, textLabel, textArea);

  // Header: the static page (index.html) provides skip link, logo and `#header-controls`; a bare root
  // (tests, embedding) gets the same chrome built here.
  const doc = root.ownerDocument;
  let headerControls = doc.getElementById('header-controls');
  let skipLink = doc.getElementById('skip-link');
  let motionSlot = doc.getElementById('motion-slot');
  const chrome: Node[] = [];
  if (!headerControls || !skipLink || !motionSlot) {
    skipLink = el('a', { id: 'skip-link', class: 'skip-link', href: '#manifest-view' }, 'Skip to table view');
    motionSlot = el('div', { id: 'motion-slot', class: 'motion-slot' });
    headerControls = el('div', { id: 'header-controls', class: 'header-controls' });
    headerControls.appendChild(motionSlot);
    const header = el('header', { class: 'site-header' });
    header.append(el('h1', { class: 'logo' }, 'Necropolis'), headerControls);
    chrome.push(skipLink, header);
  }
  const fileGroup = el('div', { class: 'file-group' });
  fileGroup.append(fileLabel, fileInput);
  // Order in the header: file input, scan, view toggle, then the Motion toggle slot (task 10).
  headerControls.insertBefore(fileGroup, motionSlot);
  headerControls.insertBefore(scanButton, motionSlot);
  headerControls.insertBefore(toggle.element, motionSlot);
  headerControls.insertBefore(copyButton, motionSlot);
  const explainer = buildExplainer();
  headerControls.insertBefore(explainer.headerLink, motionSlot);
  // The Motion toggle goes into its header slot; it also applies the stored state to the page.
  motionSlot.appendChild(createMotionControl(doc).element);
  // The Sound toggle exists only when the build-time Audio_Flag is true. Vitest has no `define`, so guard it.
  const soundToggle = mountSoundToggle(headerControls, {
    audioAvailable: typeof __NECROPOLIS_AUDIO__ !== 'undefined' && __NECROPOLIS_AUDIO__,
    storage: safeLocalStorage(),
    createAudio: (url) => new Audio(url),
    baseURI: doc.baseURI,
    announce: (message) => {
      reportStatus.textContent = message;
    },
  });
  if (soundToggle) headerControls.insertBefore(soundToggle, motionSlot);
  const openExplainerFromHash = (): void => {
    if (window.location.hash === `#${EXPLAINER_ID}`) explainer.open();
  };
  window.addEventListener('hashchange', openExplainerFromHash);

  skipLink.addEventListener('click', (event) => {
    event.preventDefault();
    toggle.set('manifest');
    manifestView.focus();
  });

  root.append(
    ...chrome,
    summary.element,
    controls,
    explainer.element,
    scanStatus,
    reportStatus,
    inputMessage,
    captureDate,
    notice,
    warningsRegion,
    view,
  );

  startFromHash();
  openExplainerFromHash();
  return { whenIdle: () => running };
}
