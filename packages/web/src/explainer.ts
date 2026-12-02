// SPDX-License-Identifier: AGPL-3.0-only

import { config } from '@necropolis/core';
import { el, safeLink, text } from './dom';

/** The one sentence that names the word "dead"; the vocabulary scan allows exactly this sentence. */
export const EXPLAINER_DEAD_SENTENCE =
  'The word "dead" is used only when a registry gives an explicit signal. Silence alone is shown as "silent since <year>" or "presumed lost".';

/** Registry sources shown as links (built through safeLink). */
export const EXPLAINER_SOURCES: ReadonlyArray<{ label: string; url: string }> = [
  { label: 'PyPI', url: 'https://pypi.org' },
  { label: 'npm', url: 'https://www.npmjs.com' },
  { label: 'OSV.dev', url: 'https://osv.dev' },
];

/** Plain copy of the explainer. Month figures come from core `config`, never from literals. */
export const EXPLAINER_COPY = {
  title: 'How it works',
  provideHeading: 'What you provide',
  provide:
    'Your requirements.txt or package.json, or the ghost fleet sample. Only direct dependencies are read. ' +
    'Your manifest is not uploaded anywhere; the page only looks up package names in the public registries.',
  objectsHeading: 'What each object means',
  objects: [
    `Ship in formation: released within ${config.ADRIFT_MONTHS} months.`,
    `Drifting hull: no release for ${config.ADRIFT_MONTHS} months or more, and no explicit signal.`,
    `Wreck: an explicit registry signal such as deprecated, yanked or Inactive, or presumed lost after ${config.WRECK_MONTHS} months or more of silence.`,
    'Contamination rings: known vulnerabilities for the pinned version. More advisories, more rings.',
    'Probe with "?": no signal. The registry did not answer or the package was not found.',
  ],
  sourcesHeading: 'Where the evidence comes from',
  sourcesIntro: 'Package facts and advisories come from the public registries:',
  verdictHeading: 'Evidence, not a verdict',
  verdict:
    'Every state comes with facts, their sources and the time they were observed. Open a package to read them.',
  deadSentence: EXPLAINER_DEAD_SENTENCE,
} as const;

export interface Explainer {
  element: HTMLDetailsElement;
  /** Short link for the header; opens the section. */
  headerLink: HTMLAnchorElement;
  /** Open the section, focus its summary and scroll it into view. */
  open(): void;
}

export const EXPLAINER_ID = 'how-it-works';

export function buildExplainer(): Explainer {
  const c = EXPLAINER_COPY;
  const element = el('details', { id: EXPLAINER_ID, class: 'explainer' });
  const summary = el('summary', {}, c.title);

  const objects = el('ul');
  for (const line of c.objects) objects.appendChild(el('li', {}, line));

  const sources = el('p');
  sources.appendChild(text(`${c.sourcesIntro} `));
  EXPLAINER_SOURCES.forEach((s, i) => {
    if (i > 0) sources.appendChild(text(i === EXPLAINER_SOURCES.length - 1 ? ', and ' : ', '));
    sources.appendChild(safeLink(s.label, s.url));
  });
  sources.appendChild(text('.'));

  element.append(
    summary,
    el('h2', {}, c.provideHeading),
    el('p', {}, c.provide),
    el('h2', {}, c.objectsHeading),
    objects,
    el('h2', {}, c.sourcesHeading),
    sources,
    el('h2', {}, c.verdictHeading),
    el('p', {}, c.verdict),
    el('p', {}, c.deadSentence),
  );

  const headerLink = el('a', { href: `#${EXPLAINER_ID}`, class: 'explainer-link' }, c.title);

  function open(): void {
    element.open = true;
    summary.focus();
    if (typeof summary.scrollIntoView === 'function') summary.scrollIntoView();
  }

  headerLink.addEventListener('click', (event) => {
    event.preventDefault();
    open();
  });

  return { element, headerLink, open };
}
