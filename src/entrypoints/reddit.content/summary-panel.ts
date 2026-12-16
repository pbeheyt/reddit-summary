import {
  cleanModelDisplayName,
  getMessages,
  type UiLocale,
  type UiMessages,
} from '@/lib/i18n';
import { renderMarkdownToFragment } from '@/lib/markdown-renderer';
import type { LlmUsage, ProgressStep } from '@/types/summary';

export type WidgetState = 'idle' | 'loading' | 'done' | 'error';

interface SummaryPanelView {
  readonly root: HTMLDivElement;
  readonly updateControls: (params: {
    state: WidgetState;
    collapsed: boolean;
    locale: UiLocale;
    currentModel: string;
    currentDurationMs: number | null;
    currentUsage: LlmUsage | null;
  }) => void;
  readonly renderBody: (params: {
    state: WidgetState;
    steps: readonly ProgressStep[];
    currentMarkdown: string;
    linkUnavailable: boolean;
    currentError: string;
    locale: UiLocale;
    onRetry: () => void;
  }) => void;
}

function formatCompactDecimal(value: number, min: number, suffix: string): string {
  const rounded = Math.max(min, Math.round(value * 10) / 10);
  const formatted = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  return `${formatted}${suffix}`;
}

export function formatSummaryMeta(params: {
  model: string;
  durationMs: number | null;
  usage: LlmUsage | null;
  locale?: UiLocale;
}): { text: string; tooltip: string } {
  const messages = getMessages(params.locale ?? 'en');
  const parts: string[] = [];
  const cleanModel = params.model ? cleanModelDisplayName(params.model) : '';
  if (cleanModel) {
    parts.push(cleanModel);
  }

  const totalTokens =
    params.usage?.totalTokens ??
    (params.usage?.promptTokens !== undefined &&
    params.usage?.completionTokens !== undefined
      ? params.usage.promptTokens + params.usage.completionTokens
      : undefined);
  if (totalTokens !== undefined && totalTokens > 0) {
    parts.push(formatCompactDecimal(totalTokens / 1000, 0.1, 'k'));
  }

  if (params.durationMs !== null && Number.isFinite(params.durationMs)) {
    parts.push(formatCompactDecimal(params.durationMs / 1000, 0.1, 's'));
  }

  let tooltip = '';
  if (
    params.usage?.promptTokens !== undefined &&
    params.usage?.completionTokens !== undefined
  ) {
    tooltip = messages.tooltipTokens(
      params.usage.promptTokens.toLocaleString('en-US'),
      params.usage.completionTokens.toLocaleString('en-US')
    );
  }

  return {
    text: parts.join(' · '),
    tooltip,
  };
}

function renderStepsList(
  doc: Document,
  steps: readonly ProgressStep[]
): HTMLDivElement {
  const list = doc.createElement('div');
  list.className = 'rs-steps';
  for (const step of steps) {
    const row = doc.createElement('div');
    row.className = 'rs-step';
    row.dataset.state = step.state;
    const icon = doc.createElement('span');
    icon.className = 'rs-step-icon';
    icon.setAttribute('aria-hidden', 'true');
    if (step.state === 'running') {
      const spinner = doc.createElement('span');
      spinner.className = 'rs-spinner';
      icon.appendChild(spinner);
    } else {
      icon.textContent = step.state === 'done' ? '✓' : '×';
    }
    const label = doc.createElement('span');
    label.textContent = step.label;
    row.append(icon, label);
    list.appendChild(row);
  }
  return list;
}

function renderErrorBox(
  doc: Document,
  message: string,
  retryLabel: string,
  onRetry: () => void
): HTMLDivElement {
  const errBox = doc.createElement('div');
  errBox.className = 'rs-error';
  errBox.setAttribute('role', 'alert');
  const msg = doc.createElement('span');
  msg.textContent = message;
  const retryBtn = doc.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'rs-foot-btn';
  retryBtn.textContent = retryLabel;
  retryBtn.addEventListener('click', onRetry);
  errBox.append(msg, retryBtn);
  return errBox;
}

function renderLinkUnavailableSection(
  doc: Document,
  messages: UiMessages
): HTMLElement {
  const section = doc.createElement('section');
  section.className = 'rs-section';
  const heading = doc.createElement('h3');
  heading.className = 'rs-heading';
  heading.textContent = messages.sectionHeadings.link.replace(/^#+\s*/, '');
  const note = doc.createElement('p');
  note.className = 'rs-muted-note';
  note.textContent = messages.linkUnavailable;
  section.append(heading, note);
  return section;
}

export function createSummaryPanel(doc: Document): SummaryPanelView {
  const root = doc.createElement('div');
  root.className = 'rs-root';

  const summaryWrap = doc.createElement('div');
  summaryWrap.className = 'rs-summary-wrap';
  summaryWrap.hidden = true;

  const panel = doc.createElement('div');
  panel.className = 'rs-panel';
  panel.setAttribute('aria-live', 'polite');

  const metaTag = doc.createElement('div');
  metaTag.className = 'rs-meta-tag';
  metaTag.hidden = true;

  summaryWrap.append(panel, metaTag);
  root.append(summaryWrap);

  return {
    root,
    updateControls: ({
      state,
      collapsed,
      locale,
      currentModel,
      currentDurationMs,
      currentUsage,
    }) => {
      const meta = formatSummaryMeta({
        model: currentModel,
        durationMs: currentDurationMs,
        usage: currentUsage,
        locale,
      });
      metaTag.textContent = meta.text;
      metaTag.title = meta.tooltip;
      metaTag.hidden = state !== 'done' || !meta.text;

      summaryWrap.hidden = collapsed;
    },
    renderBody: ({
      state,
      steps,
      currentMarkdown,
      linkUnavailable,
      currentError,
      locale,
      onRetry,
    }) => {
      const bodyMessages = getMessages(locale);
      panel.setAttribute('aria-live', state === 'loading' ? 'off' : 'polite');
      panel.replaceChildren();
      if (state === 'loading' && !currentMarkdown) {
        panel.appendChild(renderStepsList(doc, steps));
        return;
      }
      if (state === 'error') {
        panel.appendChild(
          renderErrorBox(doc, currentError, bodyMessages.retry, onRetry)
        );
        return;
      }
      if (linkUnavailable) {
        panel.appendChild(renderLinkUnavailableSection(doc, bodyMessages));
      }
      if (currentMarkdown) {
        panel.appendChild(renderMarkdownToFragment(currentMarkdown, doc));
      }
    },
  };
}
