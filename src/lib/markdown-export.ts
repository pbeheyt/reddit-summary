import type { RedditComment, RedditPostData } from '@/types/summary';

function renderCommentMd(comment: RedditComment, lines: string[]): void {
  const safeDepth = Math.max(0, Math.floor(comment.depth));
  const indent = '  '.repeat(safeDepth);
  const opBadge = comment.isOp ? ' [OP]' : '';
  const body = comment.body.replace(/\n+/g, `\n${indent}  `);
  lines.push(`${indent}- **u/${comment.author}${opBadge}** (${comment.score} pts): ${body}`);
  for (const reply of comment.replies) {
    renderCommentMd(reply, lines);
  }
}

export function formatPostAsMarkdown(post: RedditPostData): string {
  const lines: string[] = [];
  const cleanTitle = post.title.replace(/\s+/g, ' ').trim();
  lines.push(`# ${cleanTitle}`);
  lines.push('');

  const meta = [
    `- **Subreddit**: ${post.subreddit}`,
    `- **Author**: u/${post.author}`,
    `- **Score**: ${post.score} points`,
    `- **URL**: ${post.canonicalUrl}`,
  ];
  if (post.flair) {
    meta.push(`- **Flair**: ${post.flair}`);
  }
  if (post.crosspostFrom) {
    meta.push(`- **Crossposted from**: ${post.crosspostFrom}`);
  }
  if (post.externalUrl) {
    meta.push(`- **Shared link**: ${post.externalUrl}`);
  }
  lines.push(...meta);

  if (post.selftext.trim()) {
    lines.push('', '## Post', '', post.selftext.trim());
  }

  if (post.comments.length > 0) {
    lines.push('', `## Comments (${post.extractedCommentCount})`, '');
    for (const comment of post.comments) {
      renderCommentMd(comment, lines);
    }
  }

  return lines.join('\n').trim();
}
