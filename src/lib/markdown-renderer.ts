import { renderLatexToElement } from '@/lib/latex-renderer';
import { parseHttpUrl } from '@/lib/url-safety';

const ALNUM_OR_DOLLAR_RE = /[\p{L}\p{N}$]/u;
const SPACE_OR_DOLLAR_RE = /[\s$]/;
const SPACE_OR_OPEN_PUNCT_RE = /[\s([{«]/;
const WHITESPACE_RE = /\s/;
const STARTS_WITH_DIGIT_RE = /^\d/;
const MATH_OPERATOR_OR_COMMAND_RE = /[\\^_=+*/<>~|{}]/;

interface ListFrame {
  indent: number;
  tag: 'ul' | 'ol';
  listEl: HTMLUListElement | HTMLOListElement;
  lastLi: HTMLLIElement | null;
}

interface RenderState {
  readonly doc: Document;
  readonly fragment: DocumentFragment;
  currentSection: HTMLElement | null;
  listStack: ListFrame[];
  inCodeBlock: boolean;
  codeLines: string[];
  mathBlockDelimiter: '$$' | '\\[' | null;
  mathLines: string[];
}

function appendBoundedInline(
  target: HTMLElement,
  text: string,
  doc: Document,
  depth: number
): void {
  if (depth < 2) {
    appendInlineNodes(target, text, doc, depth + 1);
  } else {
    target.textContent = text;
  }
}

function tryMatchDelimitedMath(
  text: string,
  start: number,
  openDelim: string,
  closeDelim: string,
  displayMode: boolean,
  doc: Document
): { node: HTMLElement; end: number } | null {
  if (!text.startsWith(openDelim, start)) {
    return null;
  }
  const contentStart = start + openDelim.length;
  const close = text.indexOf(closeDelim, contentStart);
  if (close <= contentStart) {
    return null;
  }
  const el = renderLatexToElement(text.slice(contentStart, close), displayMode, doc);
  if (!el) {
    return null;
  }
  return { node: el, end: close + closeDelim.length };
}

function tryMatchDollarMath(
  text: string,
  start: number,
  doc: Document
): { node: HTMLElement; end: number } | null {
  const prev = start > 0 ? text[start - 1] : undefined;
  const next = text[start + 1];
  if (
    (prev !== undefined && ALNUM_OR_DOLLAR_RE.test(prev)) ||
    next === undefined ||
    SPACE_OR_DOLLAR_RE.test(next)
  ) {
    return null;
  }

  let j = start + 1;
  while (j < text.length) {
    if (text[j] === '\\' && j + 1 < text.length) {
      j += 2;
      continue;
    }
    if (text[j] === '$') {
      const beforeClose = text[j - 1];
      const afterClose = text[j + 1];
      if (
        j > start + 1 &&
        beforeClose !== undefined &&
        !SPACE_OR_OPEN_PUNCT_RE.test(beforeClose) &&
        (afterClose === undefined || !ALNUM_OR_DOLLAR_RE.test(afterClose))
      ) {
        const expr = text.slice(start + 1, j);
        if (
          STARTS_WITH_DIGIT_RE.test(expr) &&
          WHITESPACE_RE.test(expr) &&
          !MATH_OPERATOR_OR_COMMAND_RE.test(expr)
        ) {
          return null;
        }
        const el = renderLatexToElement(expr, false, doc);
        if (el) {
          return { node: el, end: j + 1 };
        }
      }
      return null;
    }
    j += 1;
  }

  return null;
}

function findSingleAsteriskClose(text: string, start: number): number {
  let j = start + 1;
  while (j < text.length) {
    if (text[j] === '*' && text[j - 1] !== '*' && text[j + 1] !== '*') {
      return j;
    }
    j += 1;
  }
  return -1;
}

function matchMarkdownLink(
  text: string,
  start: number
): { label: string; url: string; end: number } | null {
  if (text[start] !== '[') {
    return null;
  }

  let closeBracket = -1;
  for (let j = start + 1; j < text.length; j += 1) {
    if (text[j] === '[') {
      return null;
    }
    if (text[j] === ']') {
      closeBracket = j;
      break;
    }
  }

  if (closeBracket <= start + 1 || text[closeBracket + 1] !== '(') {
    return null;
  }

  const urlStart = closeBracket + 2;
  let parenDepth = 0;
  for (let j = urlStart; j < text.length; j += 1) {
    const ch = text[j];
    if (ch === undefined || WHITESPACE_RE.test(ch)) {
      return null;
    }
    if (ch === '(') {
      parenDepth += 1;
      if (parenDepth > 1) {
        return null;
      }
    } else if (ch === ')') {
      if (parenDepth === 0) {
        const label = text.slice(start + 1, closeBracket);
        const url = text.slice(urlStart, j);
        if (label.length > 0 && url.length > 0 && parseHttpUrl(url)) {
          return { label, url, end: j + 1 };
        }
        return null;
      }
      parenDepth -= 1;
    }
  }

  return null;
}

function appendInlineNodes(
  parent: HTMLElement,
  text: string,
  doc: Document,
  depth = 0
): void {
  let plainStart = 0;
  let i = 0;

  const flushPlain = (end: number): void => {
    if (end > plainStart) {
      parent.appendChild(doc.createTextNode(text.slice(plainStart, end)));
    }
  };

  while (i < text.length) {
    const ch = text[i];

    if (ch === '\\' && text[i + 1] === '$') {
      i += 2;
      continue;
    }

    if (ch === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        flushPlain(i);
        const code = doc.createElement('code');
        code.className = 'rs-inline-code';
        code.textContent = text.slice(i + 1, close);
        parent.appendChild(code);
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    if (ch === '$' && text[i + 1] === '$') {
      const match = tryMatchDelimitedMath(text, i, '$$', '$$', true, doc);
      if (match) {
        flushPlain(i);
        parent.appendChild(match.node);
        i = match.end;
        plainStart = i;
        continue;
      }
    }

    if (ch === '\\') {
      const bracketMatch = tryMatchDelimitedMath(text, i, '\\[', '\\]', true, doc);
      if (bracketMatch) {
        flushPlain(i);
        parent.appendChild(bracketMatch.node);
        i = bracketMatch.end;
        plainStart = i;
        continue;
      }
      const parenMatch = tryMatchDelimitedMath(text, i, '\\(', '\\)', false, doc);
      if (parenMatch) {
        flushPlain(i);
        parent.appendChild(parenMatch.node);
        i = parenMatch.end;
        plainStart = i;
        continue;
      }
    }

    if (ch === '$') {
      const match = tryMatchDollarMath(text, i, doc);
      if (match) {
        flushPlain(i);
        parent.appendChild(match.node);
        i = match.end;
        plainStart = i;
        continue;
      }
    }

    if (ch === '*' && text[i + 1] === '*' && text[i + 2] !== '*') {
      const close = text.indexOf('**', i + 2);
      if (close > i + 2) {
        flushPlain(i);
        const strong = doc.createElement('strong');
        appendBoundedInline(strong, text.slice(i + 2, close), doc, depth);
        parent.appendChild(strong);
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    if (ch === '*' && text[i + 1] !== '*') {
      const close = findSingleAsteriskClose(text, i);
      if (close > i + 1) {
        flushPlain(i);
        const em = doc.createElement('em');
        appendBoundedInline(em, text.slice(i + 1, close), doc, depth);
        parent.appendChild(em);
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    if (ch === '[') {
      const link = matchMarkdownLink(text, i);
      if (link) {
        flushPlain(i);
        const anchor = doc.createElement('a');
        anchor.className = 'rs-link';
        anchor.href = link.url;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        appendBoundedInline(anchor, link.label, doc, depth);
        parent.appendChild(anchor);
        i = link.end;
        plainStart = i;
        continue;
      }
    }

    i += 1;
  }

  flushPlain(text.length);
}

function measureIndent(rawLine: string): number {
  const leading = rawLine.match(/^[\t ]*/)?.[0] ?? '';
  let width = 0;
  for (const ch of leading) {
    width += ch === '\t' ? 2 : 1;
  }
  return width;
}

function getRenderTarget(state: RenderState): DocumentFragment | HTMLElement {
  return state.currentSection ?? state.fragment;
}

function appendPlainParagraph(state: RenderState, text: string): void {
  const p = state.doc.createElement('p');
  p.className = 'rs-paragraph';
  p.textContent = text;
  getRenderTarget(state).appendChild(p);
}

function appendDisplayMath(
  state: RenderState,
  expression: string,
  rawFallback: string
): void {
  const mathEl = renderLatexToElement(expression, true, state.doc);
  if (mathEl) {
    getRenderTarget(state).appendChild(mathEl);
    return;
  }
  appendPlainParagraph(state, rawFallback);
}

function appendInlineBlock(
  state: RenderState,
  tag: 'h4' | 'blockquote' | 'p',
  className: string,
  text: string
): void {
  const el = state.doc.createElement(tag);
  el.className = className;
  appendInlineNodes(el, text, state.doc);
  getRenderTarget(state).appendChild(el);
}

function appendListItem(
  state: RenderState,
  tag: 'ul' | 'ol',
  indent: number,
  content: string
): void {
  for (
    let last = state.listStack.at(-1);
    last && last.indent > indent;
    last = state.listStack.at(-1)
  ) {
    state.listStack.pop();
  }

  let top = state.listStack.at(-1);
  if (top && top.indent === indent && top.tag !== tag) {
    state.listStack.pop();
    top = state.listStack.at(-1);
  }

  if (!top) {
    const listEl = state.doc.createElement(tag);
    listEl.className = 'rs-list';
    getRenderTarget(state).appendChild(listEl);
    top = { indent, tag, listEl, lastLi: null };
    state.listStack.push(top);
  } else if (indent > top.indent && top.lastLi) {
    const subList = state.doc.createElement(tag);
    subList.className = 'rs-list rs-sublist';
    top.lastLi.appendChild(subList);
    top = { indent, tag, listEl: subList, lastLi: null };
    state.listStack.push(top);
  }

  const li = state.doc.createElement('li');
  appendInlineNodes(li, content, state.doc);
  top.listEl.appendChild(li);
  top.lastLi = li;
}

function flushCodeBlock(state: RenderState): void {
  if (!state.inCodeBlock) {
    return;
  }
  state.inCodeBlock = false;
  const pre = state.doc.createElement('pre');
  pre.className = 'rs-code-block';
  const code = state.doc.createElement('code');
  code.textContent = state.codeLines.join('\n');
  pre.appendChild(code);
  getRenderTarget(state).appendChild(pre);
  state.codeLines = [];
}

function flushUnclosedMathBlock(state: RenderState): void {
  if (state.mathBlockDelimiter === null) {
    return;
  }
  const raw = [state.mathBlockDelimiter, ...state.mathLines].join('\n');
  state.mathBlockDelimiter = null;
  state.mathLines = [];
  appendPlainParagraph(state, raw);
}

function appendHeadingSection(state: RenderState, headingText: string): void {
  const section = state.doc.createElement('section');
  section.className = 'rs-section';
  const heading = state.doc.createElement('h3');
  heading.className = 'rs-heading';
  appendInlineNodes(heading, headingText, state.doc);
  section.appendChild(heading);
  state.fragment.appendChild(section);
  state.currentSection = section;
}

function tryHandleMathBlockLine(state: RenderState, rawLine: string, trimmed: string): boolean {
  if (state.mathBlockDelimiter !== null) {
    const closing = state.mathBlockDelimiter === '$$' ? '$$' : '\\]';
    if (trimmed === closing || trimmed.endsWith(closing)) {
      if (trimmed !== closing) {
        const tail = trimmed.slice(0, -closing.length);
        if (tail) {
          state.mathLines.push(tail);
        }
      }
      const expr = state.mathLines.join('\n');
      const raw = [state.mathBlockDelimiter, ...state.mathLines, closing].join('\n');
      state.mathBlockDelimiter = null;
      state.mathLines = [];
      appendDisplayMath(state, expr, raw);
      return true;
    }
    state.mathLines.push(rawLine);
    return true;
  }

  for (const [open, close] of [
    ['$$', '$$'],
    ['\\[', '\\]'],
  ] as const) {
    if (
      trimmed.startsWith(open) &&
      trimmed.endsWith(close) &&
      trimmed.length > open.length + close.length &&
      trimmed.indexOf(close, open.length) === trimmed.length - close.length
    ) {
      state.listStack = [];
      appendDisplayMath(state, trimmed.slice(open.length, -close.length), trimmed);
      return true;
    }
    if (trimmed === open || (trimmed.startsWith(open) && trimmed.indexOf(close, open.length) === -1)) {
      state.listStack = [];
      state.mathBlockDelimiter = open;
      state.mathLines = trimmed.length > open.length ? [trimmed.slice(open.length)] : [];
      return true;
    }
  }

  return false;
}

function renderMarkdownLine(state: RenderState, rawLine: string): void {
  const trimmed = rawLine.trim();

  if (trimmed.startsWith('```')) {
    state.listStack = [];
    if (state.inCodeBlock) {
      flushCodeBlock(state);
    } else {
      state.inCodeBlock = true;
      state.codeLines = [];
    }
    return;
  }

  if (state.inCodeBlock) {
    state.codeLines.push(rawLine);
    return;
  }

  if (tryHandleMathBlockLine(state, rawLine, trimmed)) {
    return;
  }

  if (!trimmed) {
    state.listStack = [];
    return;
  }

  const subheadingMatch = trimmed.match(/^#{4,6}\s+(.+)$/);
  if (subheadingMatch?.[1]) {
    state.listStack = [];
    appendInlineBlock(state, 'h4', 'rs-subheading', subheadingMatch[1]);
    return;
  }

  const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
  if (headingMatch?.[1]) {
    state.listStack = [];
    appendHeadingSection(state, headingMatch[1]);
    return;
  }

  const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
  if (bulletMatch?.[1]) {
    appendListItem(state, 'ul', measureIndent(rawLine), bulletMatch[1]);
    return;
  }

  const orderedMatch = trimmed.match(/^\d+\.\s+(.+)$/);
  if (orderedMatch?.[1]) {
    appendListItem(state, 'ol', measureIndent(rawLine), orderedMatch[1]);
    return;
  }

  state.listStack = [];

  if (trimmed.startsWith('>')) {
    appendInlineBlock(state, 'blockquote', 'rs-quote', trimmed.replace(/^>\s*/, ''));
    return;
  }

  appendInlineBlock(state, 'p', 'rs-paragraph', trimmed);
}

export function renderMarkdownToFragment(
  markdown: string,
  doc: Document = document
): DocumentFragment {
  const state: RenderState = {
    doc,
    fragment: doc.createDocumentFragment(),
    currentSection: null,
    listStack: [],
    inCodeBlock: false,
    codeLines: [],
    mathBlockDelimiter: null,
    mathLines: [],
  };

  for (const rawLine of markdown.replace(/\r\n/g, '\n').split('\n')) {
    renderMarkdownLine(state, rawLine);
  }

  flushCodeBlock(state);
  flushUnclosedMathBlock(state);
  return state.fragment;
}
