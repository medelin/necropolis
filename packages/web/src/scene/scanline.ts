// SPDX-License-Identifier: AGPL-3.0-only

import { svgEl } from '../dom';

/** Length of the one-shot scan line sweep (design-system.md, "Motion"). */
export const SCAN_LINE_MS = 2500;

/** Same query as `motion.ts`; checked here too so reduced motion wins even if the gate was not applied yet. */
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

/** True when animations may run: the root gate is "on" and reduced motion does not match. */
export function scanLineAllowed(doc: Document): boolean {
  if (doc.documentElement.getAttribute('data-motion') !== 'on') return false;
  const win = doc.defaultView;
  if (typeof win?.matchMedia === 'function' && win.matchMedia(REDUCED_QUERY).matches) return false;
  return true;
}

/** The scan line element: a thin horizontal rule swept top to bottom by CSS (styles/motion.css). */
export function buildScanLine(width: number, height: number): SVGGElement {
  const g = svgEl('g', {
    class: 'scan-line',
    'aria-hidden': 'true',
    'pointer-events': 'none',
    style: `--scan-distance:${height}px`,
  });
  g.appendChild(
    svgEl('rect', {
      x: '0',
      y: '0',
      width: String(width),
      height: '3',
      style: 'fill:var(--running)',
      'fill-opacity': '0.7',
    }),
  );
  return g;
}

/**
 * Play the scan line once over `svg` after a scan. Does nothing (adds no element) while motion is off.
 * The element removes itself when the animation ends, with a timer as fallback.
 */
export function playScanLine(svg: SVGSVGElement, doc: Document = svg.ownerDocument): SVGGElement | undefined {
  if (!scanLineAllowed(doc)) return undefined;
  const viewBox = svg.viewBox.baseVal;
  const width = viewBox && viewBox.width > 0 ? viewBox.width : Number(svg.getAttribute('viewBox')?.split(/\s+/)[2] ?? 0);
  const height = viewBox && viewBox.height > 0 ? viewBox.height : Number(svg.getAttribute('viewBox')?.split(/\s+/)[3] ?? 0);
  const line = buildScanLine(width, height);
  const remove = (): void => line.remove();
  line.addEventListener('animationend', remove);
  doc.defaultView?.setTimeout(remove, SCAN_LINE_MS + 500);
  svg.appendChild(line);
  return line;
}
