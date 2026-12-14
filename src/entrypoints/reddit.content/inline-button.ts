const SVG_NS = 'http://www.w3.org/2000/svg';
const SUMMARY_BUTTON_SELECTOR = '[data-zen-reddit-summary-btn="true"]';
const FROZEN_BUTTON_SELECTOR = '[data-zen-reddit-summary-frozen="true"]';
const INLINE_BUTTON_BG =
  'var(--color-secondary-background, rgba(128, 128, 128, 0.14))';
const INLINE_BUTTON_HOVER_BG =
  'var(--color-secondary-background-hover, rgba(128, 128, 128, 0.22))';

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function createBaseSvg(
  size: number,
  options: { stroke?: string; strokeWidth?: string; linecap?: string },
  doc: Document
): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', options.stroke ?? 'currentColor');
  svg.setAttribute('stroke-width', options.strokeWidth ?? '1.45');
  if (options.linecap) {
    svg.setAttribute('stroke-linecap', options.linecap);
  }
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.width = `${size}px`;
  svg.style.height = `${size}px`;
  svg.style.flexShrink = '0';
  return svg;
}

function createSparkleIcon(size = 16, doc: Document = document): SVGSVGElement {
  const svg = createBaseSvg(size, {}, doc);
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute(
    'd',
    'M8 1.4C8.4 5.2 10.8 7.6 14.6 8C10.8 8.4 8.4 10.8 8 14.6C7.6 10.8 5.2 8.4 1.4 8C5.2 7.6 7.6 5.2 8 1.4Z'
  );
  svg.appendChild(path);
  return svg;
}

export function createCopyIcon(size = 15, doc: Document = document): SVGSVGElement {
  const svg = createBaseSvg(size, { linecap: 'round' }, doc);
  const rect = doc.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', '5.5');
  rect.setAttribute('y', '5.5');
  rect.setAttribute('width', '8');
  rect.setAttribute('height', '8.5');
  rect.setAttribute('rx', '1.5');
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute(
    'd',
    'M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2'
  );
  svg.append(rect, path);
  return svg;
}

export function createCheckIcon(size = 15, doc: Document = document): SVGSVGElement {
  const svg = createBaseSvg(
    size,
    { stroke: '#FF4500', strokeWidth: '2.1', linecap: 'round' },
    doc
  );
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M3.2 8.4L6.5 11.7L12.8 4.8');
  path.style.strokeDasharray = '20';
  path.style.strokeDashoffset = '0';
  svg.appendChild(path);
  return svg;
}

export function createRefreshIcon(size = 13, doc: Document = document): SVGSVGElement {
  const svg = createBaseSvg(size, { strokeWidth: '1.6', linecap: 'round' }, doc);
  const arc = doc.createElementNS(SVG_NS, 'path');
  arc.setAttribute('d', 'M13.5 8a5.5 5.5 0 1 1-1.4-3.7L13.5 5.5');
  const arrow = doc.createElementNS(SVG_NS, 'path');
  arrow.setAttribute('d', 'M13.5 2.5v3h-3');
  svg.append(arc, arrow);
  return svg;
}

export function animateCheckIcon(svg: SVGSVGElement): void {
  if (prefersReducedMotion()) {
    return;
  }
  const path = svg.querySelector('path');
  if (typeof svg.animate === 'function') {
    svg.animate(
      [
        { transform: 'scale(0.75)', opacity: 0.4 },
        { transform: 'scale(1.12)', opacity: 1, offset: 0.65 },
        { transform: 'scale(1)', opacity: 1 },
      ],
      { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  }
  if (path && typeof path.animate === 'function') {
    path.animate([{ strokeDashoffset: '20' }, { strokeDashoffset: '0' }], {
      duration: 240,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
  }
}

export function stopPointerPropagation(el: HTMLElement): void {
  const stopOnly = (event: Event): void => {
    event.stopPropagation();
  };
  el.addEventListener('pointerdown', stopOnly);
  el.addEventListener('mousedown', stopOnly);
  el.addEventListener('mouseup', stopOnly);
}

export function freezeInlineButton(button: HTMLButtonElement): void {
  button.dataset.zenRedditSummaryFrozen = 'true';
  button.style.pointerEvents = 'none';
  button.setAttribute('aria-hidden', 'true');
}

export function hasFrozenSummaryButtons(actionBar: Element): boolean {
  return actionBar.querySelector(FROZEN_BUTTON_SELECTOR) !== null;
}

export function pruneStaleActionBarButtons(
  actionBar: Element,
  keep: readonly Element[]
): void {
  const keepSet = new Set<Element>(keep);
  actionBar.querySelectorAll(SUMMARY_BUTTON_SELECTOR).forEach((existing) => {
    if (!keepSet.has(existing)) {
      existing.remove();
    }
  });
}

export function createInlineRedditButton(
  text = 'Summarize',
  icon?: SVGSVGElement,
  doc: Document = document
): {
  button: HTMLButtonElement;
  label: HTMLSpanElement;
} {
  const button = doc.createElement('button');
  button.type = 'button';
  button.dataset.zenRedditSummaryBtn = 'true';
  Object.assign(button.style, {
    position: 'relative',
    zIndex: '3',
    pointerEvents: 'auto',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '6px',
    height: '32px',
    padding: '0 12px',
    marginLeft: '0',
    border: 'none',
    borderRadius: '999px',
    background: INLINE_BUTTON_BG,
    color: 'var(--color-neutral-content-strong, #ffffff)',
    fontFamily: 'inherit',
    fontSize: '12px',
    fontWeight: '600',
    lineHeight: '1',
    cursor: 'pointer',
    outlineOffset: '2px',
    transition: 'background-color 0.15s ease, filter 0.15s ease',
  });
  button.addEventListener('mouseenter', () => {
    button.style.background = INLINE_BUTTON_HOVER_BG;
  });
  button.addEventListener('mouseleave', () => {
    button.style.background = INLINE_BUTTON_BG;
  });

  const label = doc.createElement('span');
  label.textContent = text;
  button.append(icon ?? createSparkleIcon(16, doc), label);

  return { button, label };
}
