import { asPlainRecord } from '@/lib/guards';
import { parseRedditPostUrl, type ParsedRedditUrl } from '@/lib/reddit-url';
import { parseHttpUrl } from '@/lib/url-safety';

const POST_ID_HREF_PATTERN = /\/comments\/([a-z0-9]+)(?:[/?#]|$)/i;

const ACTION_BAR_CHILD_SELECTORS = [
  'shreddit-post-share-button',
  '[name="share-button"]',
  'faceplate-tracker[noun="share"]',
  'a[data-post-click-location="comments-button"]',
  'button[data-post-click-location="comments-button"]',
  '[name="comments-action-button"]',
];

function isShadowRoot(value: unknown): value is ShadowRoot {
  return typeof ShadowRoot !== 'undefined' && value instanceof ShadowRoot;
}

function getChromeShadowRoot(element: HTMLElement): ShadowRoot | null {
  if (!('chrome' in globalThis)) {
    return null;
  }
  const chromeRec = asPlainRecord(Reflect.get(globalThis, 'chrome'));
  const domRec = asPlainRecord(chromeRec?.dom);
  const fn = domRec?.openOrClosedShadowRoot;
  if (typeof fn !== 'function') {
    return null;
  }
  try {
    const root: unknown = fn(element);
    return isShadowRoot(root) ? root : null;
  } catch (error) {
    console.debug('[reddit-summary] chrome.dom shadow root lookup failed', error);
    return null;
  }
}

function getFirefoxShadowRoot(element: Element): ShadowRoot | null {
  if (!('openOrClosedShadowRoot' in element)) {
    return null;
  }
  try {
    const candidate: unknown = Reflect.get(element, 'openOrClosedShadowRoot');
    if (typeof candidate === 'function') {
      const root: unknown = candidate.call(element);
      return isShadowRoot(root) ? root : null;
    }
    if (isShadowRoot(candidate)) {
      return candidate;
    }
  } catch (error) {
    console.debug('[reddit-summary] Firefox shadow root lookup failed', error);
  }
  return null;
}

export function getShadowRootSafe(element: Element | null): ShadowRoot | null {
  if (!element) {
    return null;
  }

  if (element.shadowRoot) {
    return element.shadowRoot;
  }

  if (element instanceof HTMLElement) {
    const chromeRoot = getChromeShadowRoot(element);
    if (chromeRoot) {
      return chromeRoot;
    }
  }

  return getFirefoxShadowRoot(element);
}

function extractPostIdFromHref(href: string | null | undefined): string | null {
  if (!href) {
    return null;
  }
  const match = href.match(POST_ID_HREF_PATTERN);
  return match?.[1]?.toLowerCase() ?? null;
}

export function queryDirectOwnedElement(
  root: Element,
  selector: string,
  ownerSelector: string
): Element | null {
  const candidates = root.querySelectorAll(selector);
  for (const el of candidates) {
    if (el.closest(ownerSelector) === root) {
      return el;
    }
  }
  return null;
}

function getPostLinkCandidates(postEl: Element): string[] {
  const rawCandidates = [
    postEl.getAttribute('permalink'),
    queryDirectOwnedElement(postEl, 'a[slot="full-post-link"]', 'shreddit-post')?.getAttribute('href'),
    queryDirectOwnedElement(postEl, 'a[slot="title"]', 'shreddit-post')?.getAttribute('href'),
  ];
  const results: string[] = [];
  for (const raw of rawCandidates) {
    const trimmed = raw?.trim();
    if (trimmed) {
      results.push(trimmed);
    }
  }
  return results;
}

export function extractPostUrlFromPost(
  postEl: Element,
  origin: string
): ParsedRedditUrl | null {
  for (const candidate of getPostLinkCandidates(postEl)) {
    const resolved = parseHttpUrl(candidate, origin);
    if (!resolved) {
      continue;
    }
    const parsed = parseRedditPostUrl(resolved.toString());
    if (parsed) {
      return parsed;
    }
  }
  return null;
}

function doesShredditPostMatchId(postEl: Element, postId: string): boolean {
  const normalizedId = postId.trim().toLowerCase();
  if (!normalizedId) {
    return false;
  }
  const fullThingId = `t3_${normalizedId}`;

  const elId = postEl.getAttribute('id')?.trim().toLowerCase();
  if (elId === fullThingId || elId === normalizedId) {
    return true;
  }

  const thingId = postEl.getAttribute('thing-id')?.trim().toLowerCase();
  if (thingId === fullThingId || thingId === normalizedId) {
    return true;
  }

  for (const candidate of getPostLinkCandidates(postEl)) {
    if (extractPostIdFromHref(candidate) === normalizedId) {
      return true;
    }
  }

  return false;
}

export function isCommentsPagePost(postEl: Element): boolean {
  return postEl.getAttribute('view-context')?.trim().toLowerCase() === 'commentspage';
}

function isFeedCardPost(postEl: Element): boolean {
  if (postEl.closest('shreddit-feed')) {
    return true;
  }
  if (postEl.hasAttribute('feedindex') || postEl.hasAttribute('feed-index')) {
    return true;
  }
  const viewContext = postEl.getAttribute('view-context')?.trim().toLowerCase() ?? '';
  if (
    viewContext &&
    !isCommentsPagePost(postEl) &&
    (viewContext.includes('feed') ||
      viewContext.includes('search') ||
      viewContext.includes('profile'))
  ) {
    return true;
  }
  return false;
}

export function findShredditPostById(
  doc: Document,
  postId: string,
  options?: { excludeFeedCards?: boolean }
): Element | null {
  const candidates = doc.querySelectorAll('shreddit-post');
  const excludeFeedCards = options?.excludeFeedCards === true;
  let nestedMatch: Element | null = null;

  for (const postEl of candidates) {
    if (!doesShredditPostMatchId(postEl, postId)) {
      continue;
    }
    if (excludeFeedCards && isFeedCardPost(postEl)) {
      continue;
    }
    if (!postEl.parentElement?.closest('shreddit-post')) {
      return postEl;
    }
    if (!nestedMatch) {
      nestedMatch = postEl;
    }
  }

  return nestedMatch;
}

export function resolveLivePostAnchor(
  doc: Document,
  currentEl: Element | null,
  postId: string
): Element | null {
  if (currentEl?.isConnected && doesShredditPostMatchId(currentEl, postId)) {
    return currentEl;
  }
  return findShredditPostById(doc, postId, { excludeFeedCards: true });
}

function queryActionBarInRoot(
  root: ShadowRoot | Element,
  hostEl: Element
): HTMLElement | null {
  const isLightDom = root === hostEl;
  for (const selector of ACTION_BAR_CHILD_SELECTORS) {
    const match = isLightDom
      ? queryDirectOwnedElement(hostEl, selector, 'shreddit-post')
      : root.querySelector(selector);
    const parent = match?.parentElement;
    if (parent instanceof HTMLElement && parent !== hostEl) {
      return parent;
    }
  }

  const directRow = isLightDom
    ? queryDirectOwnedElement(hostEl, '[data-testid="action-row"]', 'shreddit-post')
    : root.querySelector('[data-testid="action-row"]');
  if (directRow instanceof HTMLElement && directRow !== hostEl) {
    return directRow;
  }

  return null;
}

export function findActionBarContainer(
  shredditPost: Element | null
): HTMLElement | null {
  if (!shredditPost) {
    return null;
  }

  const shadowRoot = getShadowRootSafe(shredditPost);
  if (shadowRoot) {
    const shadowMatch = queryActionBarInRoot(shadowRoot, shredditPost);
    if (shadowMatch) {
      return shadowMatch;
    }
  }

  return queryActionBarInRoot(shredditPost, shredditPost);
}
