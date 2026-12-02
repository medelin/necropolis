// SPDX-License-Identifier: AGPL-3.0-only

import { safeRegistryUrl } from '@necropolis/core';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Create an HTML element; `text` becomes a text node (textContent), attrs go through setAttribute. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Same for SVG elements, via createElementNS. */
export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A text node. The only path for registry text that is not an element's text. */
export function text(value: string): Text {
  return document.createTextNode(value);
}

/**
 * The only function in packages/web that creates an <a> from registry-derived data.
 * `url` is validated with the core safeRegistryUrl; the anchor is built only from the
 * canonical href it returns. Anything else yields a plain text node.
 */
export function safeLink(label: string, url: string | undefined): HTMLAnchorElement | Text {
  if (url === undefined) return text(label);
  const href = safeRegistryUrl(url);
  if (href === undefined) return text(label);
  const a = document.createElement('a');
  a.setAttribute('href', href);
  a.setAttribute('rel', 'noopener noreferrer');
  a.textContent = label;
  return a;
}
