import temml, { type Options } from 'temml';
import { asPlainRecord } from '@/lib/guards';

const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';

const BASE_TEMML_OPTIONS: Options = {
  throwOnError: true,
  trust: false,
  maxExpand: 200,
  maxSize: [20, 20],
  strict: false,
  xml: false,
};

function asObjectRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function serializeStyle(style: unknown): string {
  const rec = asPlainRecord(style);
  if (!rec) {
    return '';
  }
  const parts: string[] = [];
  for (const [key, value] of Object.entries(rec)) {
    if (typeof value === 'string' && value.length > 0) {
      const kebab = key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
      parts.push(`${kebab}:${value};`);
    }
  }
  return parts.join('');
}

function applyCommonAttributes(el: Element, node: Record<string, unknown>): void {
  const attrs = asPlainRecord(node.attributes);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (typeof value === 'string') {
        el.setAttribute(key, value);
      }
    }
  }

  if (Array.isArray(node.classes)) {
    const cls = node.classes
      .filter((item): item is string => typeof item === 'string' && item.length > 0)
      .join(' ');
    if (cls) {
      el.setAttribute('class', cls);
    }
  }

  const styleStr = serializeStyle(node.style);
  if (styleStr) {
    el.setAttribute('style', styleStr);
  }
}

function appendConvertedChildren(
  target: Element | DocumentFragment,
  children: unknown[],
  doc: Document
): void {
  for (const child of children) {
    const childNode = virtualNodeToDom(child, doc);
    if (childNode) {
      target.appendChild(childNode);
    }
  }
}

function virtualNodeToDom(rawNode: unknown, doc: Document): Node | null {
  const node = asObjectRecord(rawNode);
  if (!node) {
    return null;
  }

  if (typeof node.text === 'string') {
    return doc.createTextNode(node.text);
  }

  if (typeof node.type === 'string') {
    const el = doc.createElementNS(MATHML_NS, node.type);
    applyCommonAttributes(el, node);
    if (Array.isArray(node.children)) {
      appendConvertedChildren(el, node.children, doc);
    }
    return el;
  }

  if (Array.isArray(node.children)) {
    if ('classes' in node || 'attributes' in node || 'style' in node) {
      if ('href' in node || 'src' in node) {
        return null;
      }
      const span = doc.createElement('span');
      applyCommonAttributes(span, node);
      appendConvertedChildren(span, node.children, doc);
      return span;
    }
    const frag = doc.createDocumentFragment();
    appendConvertedChildren(frag, node.children, doc);
    return frag;
  }

  return null;
}

export function renderLatexToElement(
  expression: string,
  displayMode: boolean,
  doc: Document = document
): HTMLElement | null {
  const trimmed = expression.trim();
  if (!trimmed) {
    return null;
  }

  let tree: unknown;
  try {
    tree = temml.__renderToMathMLTree(trimmed, {
      ...BASE_TEMML_OPTIONS,
      displayMode,
    });
  } catch {
    return null;
  }

  const domNode = virtualNodeToDom(tree, doc);
  if (!domNode) {
    return null;
  }

  const container = doc.createElement(displayMode ? 'div' : 'span');
  container.className = displayMode ? 'rs-math-block' : 'rs-math';
  container.appendChild(domNode);

  if (!container.querySelector('math')) {
    return null;
  }

  return container;
}
