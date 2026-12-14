import { createTimeoutSignal } from '@/lib/abort';
import {
  createRawCommentNode,
  isIgnoredCommentAuthor,
  MAX_OP_COMMENT_DEPTH,
  MAX_TOTAL_COMMENTS_CHARS,
  type RawCommentNode,
  selectCommentsFromTree,
  truncateText,
} from '@/lib/comment-selector';
import {
  findShredditPostById,
  queryDirectOwnedElement,
} from '@/lib/dom-anchor';
import { asPlainRecord } from '@/lib/guards';
import {
  extractImagesFromDom,
  extractImagesFromRedditJson,
} from '@/lib/image-extractor';
import { extractLinksFromPost } from '@/lib/link-extractor';
import { parseRedditPostUrl } from '@/lib/reddit-url';
import { parseHttpUrl } from '@/lib/url-safety';
import type { RedditComment, RedditPostData } from '@/types/summary';

const MAX_SELFTEXT_CHARS = 16000;
const REDDIT_FETCH_TIMEOUT_MS = 10_000;

function isInternalRedditUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('/')) {
    return true;
  }
  const parsed = parseHttpUrl(rawUrl);
  if (!parsed) {
    return true;
  }
  const host = parsed.hostname.toLowerCase();
  return (
    host === 'reddit.com' ||
    host.endsWith('.reddit.com') ||
    host === 'redd.it' ||
    host.endsWith('.redd.it')
  );
}

function normalizeText(text: string | null | undefined): string {
  if (!text) {
    return '';
  }
  return text.replace(/(\s*\n\s*)+/g, '\n').trim();
}

function readOptionalString(
  record: Record<string, unknown> | null,
  key: string
): string | undefined {
  const val = record?.[key];
  return typeof val === 'string' ? val : undefined;
}

function readOptionalNumber(
  record: Record<string, unknown> | null,
  key: string
): number | undefined {
  const val = record?.[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function parseRawCommentNodes(
  nodes: unknown[],
  depth: number,
  parent: RawCommentNode | null,
  idCounter: { next: number }
): RawCommentNode[] {
  if (depth > MAX_OP_COMMENT_DEPTH) {
    return [];
  }

  const parsed: RawCommentNode[] = [];

  for (const rawNode of nodes) {
    const node = asPlainRecord(rawNode);
    if (!node || node.kind !== 't1') {
      continue;
    }
    const data = asPlainRecord(node.data);
    if (!data) {
      continue;
    }

    const author = (readOptionalString(data, 'author') ?? '').trim() || 'Anonyme';
    if (isIgnoredCommentAuthor(author)) {
      continue;
    }

    const commentNode = createRawCommentNode({
      id: idCounter.next++,
      author,
      body: normalizeText(readOptionalString(data, 'body')),
      score: readOptionalNumber(data, 'score') ?? 0,
      depth,
      isOp: data.is_submitter === true,
      parent,
    });

    const repliesObj = asPlainRecord(data.replies);
    const repliesData = asPlainRecord(repliesObj?.data);
    if (Array.isArray(repliesData?.children)) {
      commentNode.replies = parseRawCommentNodes(
        repliesData.children,
        depth + 1,
        commentNode,
        idCounter
      );
    }

    parsed.push(commentNode);
  }

  return parsed;
}

function extractListingChildren(listing: unknown): unknown[] | null {
  const listingRec = asPlainRecord(listing);
  const dataRec = asPlainRecord(listingRec?.data);
  return Array.isArray(dataRec?.children) ? dataRec.children : null;
}

function extractJsonListings(payload: unknown): {
  postRaw: Record<string, unknown>;
  commentsListing: unknown;
} {
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new Error('Invalid Reddit JSON payload');
  }
  const postChildren = extractListingChildren(payload[0]);
  const firstChild = asPlainRecord(postChildren?.[0]);
  const postRaw = asPlainRecord(firstChild?.data);
  if (!postRaw) {
    throw new Error('Post data missing in Reddit JSON');
  }
  return {
    postRaw,
    commentsListing: payload.length > 1 ? payload[1] : null,
  };
}

function resolveExternalUrlFromRecord(
  record: Record<string, unknown> | null
): string | null {
  if (!record || record.is_self === true) {
    return null;
  }
  const candidateUrl = readOptionalString(record, 'url');
  if (candidateUrl && !isInternalRedditUrl(candidateUrl)) {
    return candidateUrl;
  }
  return null;
}

function resolveJsonExternalUrl(
  postRaw: Record<string, unknown>,
  crosspostParent: Record<string, unknown> | null
): string | null {
  return (
    resolveExternalUrlFromRecord(postRaw) ??
    resolveExternalUrlFromRecord(crosspostParent)
  );
}

function extractJsonComments(
  commentsListing: unknown,
  includeComments: boolean,
  maxTotalCommentsChars: number
): { comments: RedditComment[]; count: number } {
  if (!includeComments || commentsListing === null) {
    return { comments: [], count: 0 };
  }
  const commentChildren = extractListingChildren(commentsListing);
  if (!commentChildren) {
    return { comments: [], count: 0 };
  }
  const roots = parseRawCommentNodes(commentChildren, 0, null, { next: 1 });
  return selectCommentsFromTree(roots, maxTotalCommentsChars);
}

export function parseRedditJsonPayload(
  payload: unknown,
  postId: string,
  canonicalUrl: string,
  includeComments: boolean,
  maxTotalCommentsChars = MAX_TOTAL_COMMENTS_CHARS
): RedditPostData {
  const { postRaw, commentsListing } = extractJsonListings(payload);
  const crosspostList = Array.isArray(postRaw.crosspost_parent_list)
    ? postRaw.crosspost_parent_list
    : [];
  const crosspostParent = asPlainRecord(crosspostList[0]);

  const selftext =
    normalizeText(readOptionalString(postRaw, 'selftext')) ||
    normalizeText(readOptionalString(crosspostParent, 'selftext'));
  const externalUrl = resolveJsonExternalUrl(postRaw, crosspostParent);
  const { comments, count: extractedCommentCount } = extractJsonComments(
    commentsListing,
    includeComments,
    maxTotalCommentsChars
  );
  const rawFlair = readOptionalString(postRaw, 'link_flair_text');

  return {
    id: postId,
    canonicalUrl,
    subreddit: readOptionalString(postRaw, 'subreddit_name_prefixed') ?? 'r/reddit',
    title: normalizeText(readOptionalString(postRaw, 'title')) || 'Sans titre',
    author: readOptionalString(postRaw, 'author') ?? 'Anonyme',
    score: readOptionalNumber(postRaw, 'score') ?? 0,
    flair: rawFlair ? normalizeText(rawFlair) : null,
    selftext: truncateText(selftext, MAX_SELFTEXT_CHARS),
    externalUrl,
    extractableLinks: extractLinksFromPost(externalUrl, selftext),
    extractableImages: extractImagesFromRedditJson(postRaw, crosspostParent),
    crosspostFrom: readOptionalString(crosspostParent, 'subreddit_name_prefixed') ?? null,
    totalComments: readOptionalNumber(postRaw, 'num_comments') ?? extractedCommentCount,
    comments,
    extractedCommentCount,
    source: 'json',
  };
}

function parseNumericScore(raw: string | null | undefined): number {
  if (!raw) {
    return 0;
  }
  const clean = raw.trim().toLowerCase().replace(',', '.');
  if (clean.endsWith('m')) {
    const num = Number.parseFloat(clean.slice(0, -1));
    return Number.isFinite(num) ? Math.round(num * 1_000_000) : 0;
  }
  if (clean.endsWith('k')) {
    const num = Number.parseFloat(clean.slice(0, -1));
    return Number.isFinite(num) ? Math.round(num * 1000) : 0;
  }
  const parsed = Number.parseInt(clean.replace(/[^\d-]/g, ''), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function extractPostBodyFromDom(scopeRoot: ParentNode): string {
  const bodySelectors = [
    '[property="schema:articleBody"]',
    'div[data-post-click-location="text-body"]',
    '.text-neutral-content[slot="text-body"]',
  ];
  for (const selector of bodySelectors) {
    const el = scopeRoot.querySelector(selector);
    if (el?.textContent) {
      const selftext = normalizeText(
        el instanceof HTMLElement && el.innerText ? el.innerText : el.textContent
      );
      if (selftext) {
        return selftext;
      }
    }
  }
  return '';
}

function extractCommentsFromDom(
  doc: Document,
  postAuthor: string
): { comments: RedditComment[]; count: number } {
  const roots: RawCommentNode[] = [];
  const nodeByElement = new Map<Element, RawCommentNode>();
  const ignoredElements = new Set<Element>();
  const idCounter = { next: 1 };

  for (const el of doc.querySelectorAll('shreddit-comment')) {
    const parentEl = el.parentElement?.closest('shreddit-comment') ?? null;
    if (parentEl && ignoredElements.has(parentEl)) {
      ignoredElements.add(el);
      continue;
    }

    const depthRaw = Number.parseInt(el.getAttribute('depth') ?? '0', 10);
    const depth = Number.isFinite(depthRaw) ? Math.max(0, depthRaw) : 0;
    if (depth > MAX_OP_COMMENT_DEPTH) {
      continue;
    }

    const authorLink = queryDirectOwnedElement(
      el,
      'a[data-testid="comment_author_link"]',
      'shreddit-comment'
    );
    const commentAuthor =
      normalizeText(el.getAttribute('author')) ||
      normalizeText(authorLink?.textContent) ||
      'Anonyme';
    if (isIgnoredCommentAuthor(commentAuthor)) {
      ignoredElements.add(el);
      continue;
    }

    const contentEl = queryDirectOwnedElement(el, 'div[slot="comment"]', 'shreddit-comment');
    const parentNode = parentEl ? (nodeByElement.get(parentEl) ?? null) : null;
    const rawNode = createRawCommentNode({
      id: idCounter.next++,
      author: commentAuthor,
      body: normalizeText(contentEl?.textContent),
      score: parseNumericScore(el.getAttribute('score')),
      depth,
      isOp: postAuthor !== 'Anonyme' && commentAuthor === postAuthor,
      isDeletedFlag: el.hasAttribute('is-comment-deleted') || el.hasAttribute('deleted'),
      parent: parentNode,
    });

    nodeByElement.set(el, rawNode);
    if (parentNode) {
      parentNode.replies.push(rawNode);
    } else {
      roots.push(rawNode);
    }
  }

  return selectCommentsFromTree(roots, MAX_TOTAL_COMMENTS_CHARS);
}

function resolveDomPostElement(doc: Document, postId: string): Element | null {
  return (
    findShredditPostById(doc, postId, { excludeFeedCards: true }) ??
    findShredditPostById(doc, postId) ??
    doc.querySelector('shreddit-post')
  );
}

function extractDomPostMetadata(doc: Document, shredditPost: Element | null) {
  const scopeRoot: ParentNode = shredditPost ?? doc;
  const titleFromAttr = shredditPost?.getAttribute('post-title');
  const titleFromHeading =
    shredditPost?.querySelector('h1')?.textContent ?? doc.querySelector('h1')?.textContent;
  const externalUrlAttr = shredditPost?.getAttribute('content-href')?.trim() ?? null;
  const totalCommentsAttr = Number.parseInt(
    shredditPost?.getAttribute('comment-count') ?? '',
    10
  );

  return {
    title: normalizeText(titleFromAttr ?? titleFromHeading) || 'Sans titre',
    subreddit:
      normalizeText(shredditPost?.getAttribute('subreddit-prefixed-name')) ||
      normalizeText(scopeRoot.querySelector('a[data-testid="subreddit-name"]')?.textContent) ||
      'r/reddit',
    author:
      normalizeText(shredditPost?.getAttribute('author')) ||
      normalizeText(scopeRoot.querySelector('span[slot="authorName"] a')?.textContent) ||
      'Anonyme',
    score: parseNumericScore(shredditPost?.getAttribute('score')),
    selftext: extractPostBodyFromDom(scopeRoot),
    externalUrl:
      externalUrlAttr && !isInternalRedditUrl(externalUrlAttr) ? externalUrlAttr : null,
    totalCommentsAttr: Number.isFinite(totalCommentsAttr) ? totalCommentsAttr : null,
  };
}

export function extractFromDom(
  doc: Document,
  postId: string,
  canonicalUrl: string,
  includeComments: boolean
): RedditPostData {
  const shredditPost = resolveDomPostElement(doc, postId);
  const meta = extractDomPostMetadata(doc, shredditPost);
  const { comments, count: extractedCommentCount } = includeComments
    ? extractCommentsFromDom(doc, meta.author)
    : { comments: [], count: 0 };

  return {
    id: postId,
    canonicalUrl,
    subreddit: meta.subreddit,
    title: meta.title,
    author: meta.author,
    score: meta.score,
    flair: null,
    selftext: truncateText(meta.selftext, MAX_SELFTEXT_CHARS),
    externalUrl: meta.externalUrl,
    extractableLinks: extractLinksFromPost(meta.externalUrl, meta.selftext),
    extractableImages: extractImagesFromDom(shredditPost),
    crosspostFrom: null,
    totalComments: meta.totalCommentsAttr ?? extractedCommentCount,
    comments,
    extractedCommentCount,
    source: 'dom',
  };
}

export async function extractRedditPost(
  url: string,
  includeComments: boolean,
  doc: Document = document,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<RedditPostData> {
  const parsed = parseRedditPostUrl(url);
  if (!parsed) {
    throw new Error('URL Reddit non reconnue pour un post.');
  }

  const jsonUrl = `${parsed.canonicalUrl}.json?limit=100&depth=4&sort=best&raw_json=1`;
  const timeout = createTimeoutSignal(signal, REDDIT_FETCH_TIMEOUT_MS);

  try {
    const response = await fetchImpl(jsonUrl, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: timeout.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const json: unknown = await response.json();
    return parseRedditJsonPayload(json, parsed.postId, parsed.canonicalUrl, includeComments);
  } catch (error) {
    if (timeout.isExternalAbort(error)) {
      throw error;
    }
    console.warn('[reddit-summary] JSON extraction failed, falling back to DOM', error);
    return extractFromDom(doc, parsed.postId, parsed.canonicalUrl, includeComments);
  } finally {
    timeout.cleanup();
  }
}
