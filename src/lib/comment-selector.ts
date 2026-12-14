import type { RedditComment } from '@/types/summary';

export const MAX_TOTAL_COMMENTS_CHARS = 50000;
export const MAX_COMMENT_CHARS = 2000;
export const MAX_COMMENT_DEPTH = 3;
export const MAX_OP_COMMENT_DEPTH = 4;

const OP_BUDGET_RATIO = 0.2;
const DEPTH_ZERO_BUDGET_RATIO = 0.6;
const REPLIES_CAP_BY_DEPTH = [Number.POSITIVE_INFINITY, 4, 2, 1] as const;
const DELETED_COMMENT_PLACEHOLDER = '[deleted comment]';
const TRUNCATION_SUFFIX = '\n[… truncated]';
const IGNORED_AUTHORS = new Set(['AutoModerator']);
const DELETED_AUTHORS = new Set(['[deleted]', '[removed]']);
const IGNORED_BODIES = new Set(['[deleted]', '[removed]', '']);

export interface RawCommentNode {
  id: number;
  author: string;
  body: string;
  score: number;
  depth: number;
  isOp: boolean;
  isPlaceholder: boolean;
  parent: RawCommentNode | null;
  replies: RawCommentNode[];
}

export interface RawCommentInput {
  id: number;
  author: string;
  body: string;
  score: number;
  depth: number;
  isOp: boolean;
  isDeletedFlag?: boolean;
  parent: RawCommentNode | null;
}

interface SelectionState {
  keptBodies: Map<number, string>;
  remainingChars: number;
}

export function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0) {
    return '';
  }
  if (text.length <= maxChars) {
    return text;
  }
  if (maxChars <= TRUNCATION_SUFFIX.length) {
    return text.slice(0, maxChars).trimEnd();
  }
  const headLimit = maxChars - TRUNCATION_SUFFIX.length;
  return `${text.slice(0, headLimit).trimEnd()}${TRUNCATION_SUFFIX}`;
}

export function isIgnoredCommentAuthor(author: string): boolean {
  return IGNORED_AUTHORS.has(author);
}

export function createRawCommentNode(input: RawCommentInput): RawCommentNode {
  const isDeleted =
    Boolean(input.isDeletedFlag) ||
    DELETED_AUTHORS.has(input.author) ||
    IGNORED_BODIES.has(input.body);

  return {
    id: input.id,
    author: isDeleted ? '[deleted]' : input.author,
    body: isDeleted ? DELETED_COMMENT_PLACEHOLDER : input.body,
    score: isDeleted ? 0 : input.score,
    depth: input.depth,
    isOp: !isDeleted && input.isOp,
    isPlaceholder: isDeleted,
    parent: input.parent,
    replies: [],
  };
}

function pruneEmptyDeletedNodes(
  nodes: readonly RawCommentNode[],
  parent: RawCommentNode | null = null
): RawCommentNode[] {
  const kept: RawCommentNode[] = [];
  for (const node of nodes) {
    const clone: RawCommentNode = {
      ...node,
      parent,
      replies: [],
    };
    clone.replies = pruneEmptyDeletedNodes(node.replies, clone);
    if (clone.isPlaceholder && clone.replies.length === 0) {
      continue;
    }
    kept.push(clone);
  }
  return kept;
}

function compareRepliesPriority(a: RawCommentNode, b: RawCommentNode): number {
  if (a.isOp !== b.isOp) {
    return a.isOp ? -1 : 1;
  }
  return b.score - a.score;
}

function collectOpNodes(
  nodes: readonly RawCommentNode[],
  out: RawCommentNode[]
): void {
  for (const node of nodes) {
    if (node.isOp && node.depth <= MAX_OP_COMMENT_DEPTH) {
      out.push(node);
    }
    collectOpNodes(node.replies, out);
  }
}

function buildAncestorChain(node: RawCommentNode): RawCommentNode[] {
  const chain: RawCommentNode[] = [];
  let current: RawCommentNode | null = node;
  while (current) {
    chain.push(current);
    current = current.parent;
  }
  return chain.reverse();
}

function tryKeepNode(
  state: SelectionState,
  node: RawCommentNode,
  passRemaining: number
): number {
  if (state.keptBodies.has(node.id)) {
    return 0;
  }
  const allowed = Math.min(MAX_COMMENT_CHARS, state.remainingChars, passRemaining);
  if (allowed <= 0) {
    return 0;
  }
  const bounded = node.isPlaceholder
    ? allowed >= node.body.length
      ? node.body
      : ''
    : truncateText(node.body, allowed);
  if (!bounded) {
    return 0;
  }
  state.keptBodies.set(node.id, bounded);
  state.remainingChars -= bounded.length;
  return bounded.length;
}

function estimateChainCost(
  chain: readonly RawCommentNode[],
  keptBodies: ReadonlyMap<number, string>
): number {
  let total = 0;
  for (const node of chain) {
    if (!keptBodies.has(node.id)) {
      total += Math.min(MAX_COMMENT_CHARS, node.body.length);
    }
  }
  return total;
}

function selectOpBranches(
  roots: readonly RawCommentNode[],
  state: SelectionState,
  maxTotalChars: number
): void {
  let opPassRemaining = Math.floor(maxTotalChars * OP_BUDGET_RATIO);
  const opNodes: RawCommentNode[] = [];
  collectOpNodes(roots, opNodes);

  for (const opNode of opNodes) {
    if (opPassRemaining <= 0 || state.remainingChars <= 0) {
      break;
    }
    const chain = buildAncestorChain(opNode);
    const available = Math.min(opPassRemaining, state.remainingChars);
    const ancestorsCost = estimateChainCost(chain.slice(0, -1), state.keptBodies);
    if (ancestorsCost >= available) {
      continue;
    }
    for (const ancestor of chain) {
      if (opPassRemaining <= 0 || state.remainingChars <= 0) {
        break;
      }
      opPassRemaining -= tryKeepNode(state, ancestor, opPassRemaining);
    }
  }
}

function selectDepthZero(
  roots: readonly RawCommentNode[],
  state: SelectionState,
  budgetLimit: number
): void {
  let passRemaining = budgetLimit;
  for (const root of roots) {
    if (passRemaining <= 0 || state.remainingChars <= 0) {
      break;
    }
    passRemaining -= tryKeepNode(state, root, passRemaining);
  }
}

function selectBfsReplies(
  roots: readonly RawCommentNode[],
  state: SelectionState,
  capped: boolean
): void {
  let currentParents = roots.filter((root) => state.keptBodies.has(root.id));

  for (
    let depth = 1;
    depth <= MAX_COMMENT_DEPTH && currentParents.length > 0 && state.remainingChars > 0;
    depth += 1
  ) {
    const cap = capped ? (REPLIES_CAP_BY_DEPTH[depth] ?? 1) : Number.POSITIVE_INFINITY;
    const nextParents: RawCommentNode[] = [];

    for (const parent of currentParents) {
      if (state.remainingChars <= 0) {
        break;
      }
      const candidates = parent.replies
        .filter((child) => child.depth <= MAX_COMMENT_DEPTH)
        .sort(compareRepliesPriority)
        .slice(0, cap);

      for (const child of candidates) {
        if (state.remainingChars <= 0) {
          break;
        }
        tryKeepNode(state, child, state.remainingChars);
        if (state.keptBodies.has(child.id)) {
          nextParents.push(child);
        }
      }
    }

    currentParents = nextParents;
  }
}

function rebuildSelectedTree(
  nodes: readonly RawCommentNode[],
  keptBodies: ReadonlyMap<number, string>,
  counter: { count: number }
): RedditComment[] {
  const rebuilt: RedditComment[] = [];

  for (const node of nodes) {
    const body = keptBodies.get(node.id);
    if (body === undefined) {
      continue;
    }
    const replies = rebuildSelectedTree(node.replies, keptBodies, counter);
    if (node.isPlaceholder && replies.length === 0) {
      continue;
    }
    if (!node.isPlaceholder) {
      counter.count += 1;
    }
    rebuilt.push({
      author: node.author,
      body,
      score: node.score,
      depth: node.depth,
      isOp: node.isOp,
      replies,
    });
  }

  return rebuilt;
}

export function selectCommentsFromTree(
  rawRoots: readonly RawCommentNode[],
  maxTotalChars = MAX_TOTAL_COMMENTS_CHARS
): { comments: RedditComment[]; count: number } {
  const roots = pruneEmptyDeletedNodes(rawRoots);
  if (roots.length === 0 || maxTotalChars <= 0) {
    return { comments: [], count: 0 };
  }

  const state: SelectionState = {
    keptBodies: new Map<number, string>(),
    remainingChars: maxTotalChars,
  };

  selectOpBranches(roots, state, maxTotalChars);
  selectDepthZero(roots, state, Math.floor(maxTotalChars * DEPTH_ZERO_BUDGET_RATIO));
  selectBfsReplies(roots, state, true);

  if (state.remainingChars > 0) {
    selectDepthZero(roots, state, state.remainingChars);
  }
  if (state.remainingChars > 0) {
    selectBfsReplies(roots, state, false);
  }

  const counter = { count: 0 };
  const comments = rebuildSelectedTree(roots, state.keptBodies, counter);
  return { comments, count: counter.count };
}
