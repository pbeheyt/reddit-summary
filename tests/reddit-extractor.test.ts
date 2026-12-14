import { describe, expect, it } from 'vitest';
import {
  extractFromDom,
  parseRedditJsonPayload,
} from '@/lib/reddit-extractor';
import { parseRedditPostUrl } from '@/lib/reddit-url';

describe('parseRedditPostUrl', () => {
  it('accepte une URL de post standard et normalise les commentaires ciblés', () => {
    expect(
      parseRedditPostUrl(
        'https://www.reddit.com/r/LocalLLaMA/comments/1abc23/my_post_title/comment_xyz/?utm_source=share'
      )
    ).toEqual({
      postId: '1abc23',
      canonicalUrl: 'https://www.reddit.com/r/LocalLLaMA/comments/1abc23',
    });
  });

  it('rejette les feeds et old.reddit.com', () => {
    expect(parseRedditPostUrl('https://www.reddit.com/r/france/')).toBeNull();
    expect(
      parseRedditPostUrl('https://old.reddit.com/r/france/comments/1abc23/test/')
    ).toBeNull();
  });
});

describe('parseRedditJsonPayload', () => {
  it('extrait le post, le crosspost, filtre AutoModerator et [deleted], et conserve la hiérarchie', () => {
    const payload = [
      {
        data: {
          children: [
            {
              data: {
                title: 'Test Title',
                selftext: '',
                subreddit_name_prefixed: 'r/typescript',
                author: 'alice',
                score: 142,
                link_flair_text: 'Discussion',
                is_self: false,
                url: 'https://example.com/article',
                permalink: '/r/typescript/comments/xyz/test_title/',
                num_comments: 12,
                crosspost_parent_list: [
                  {
                    subreddit_name_prefixed: 'r/javascript',
                    selftext: 'Contenu hérité du crosspost',
                  },
                ],
              },
            },
          ],
        },
      },
      {
        data: {
          children: [
            {
              kind: 't1',
              data: { author: 'AutoModerator', body: 'Message bot', score: 1 },
            },
            {
              kind: 't1',
              data: { author: 'user1', body: '[deleted]', score: 0 },
            },
            {
              kind: 't1',
              data: {
                author: 'bob',
                body: 'Très bon point !',
                score: 55,
                is_submitter: false,
                replies: {
                  data: {
                    children: [
                      {
                        kind: 't1',
                        data: {
                          author: 'alice',
                          body: 'Merci pour le retour',
                          score: 12,
                          is_submitter: true,
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    ];

    const result = parseRedditJsonPayload(
      payload,
      'xyz',
      'https://www.reddit.com/r/typescript/comments/xyz',
      true
    );

    expect(result.title).toBe('Test Title');
    expect(result.selftext).toBe('Contenu hérité du crosspost');
    expect(result.crosspostFrom).toBe('r/javascript');
    expect(result.externalUrl).toBe('https://example.com/article');
    expect(result.extractedCommentCount).toBe(2);
    expect(result.comments[0]?.author).toBe('bob');
    expect(result.comments[0]?.replies[0]?.isOp).toBe(true);
  });

  it('conserve un parent [deleted] en squelette si des réponses valides existent dessous', () => {
    const payload = [
      {
        data: {
          children: [
            {
              data: {
                title: 'Deleted parent test',
                selftext: 'Post',
                subreddit_name_prefixed: 'r/test',
                author: 'op',
                score: 10,
                is_self: true,
                num_comments: 3,
              },
            },
          ],
        },
      },
      {
        data: {
          children: [
            {
              kind: 't1',
              data: {
                author: '[deleted]',
                body: '[deleted]',
                score: 0,
                replies: {
                  data: {
                    children: [
                      {
                        kind: 't1',
                        data: {
                          author: 'carol',
                          body: 'Réponse très utile sous parent supprimé',
                          score: 120,
                        },
                      },
                    ],
                  },
                },
              },
            },
            {
              kind: 't1',
              data: {
                author: '[removed]',
                body: '[removed]',
                score: 0,
              },
            },
          ],
        },
      },
    ];

    const result = parseRedditJsonPayload(
      payload,
      'del1',
      'https://www.reddit.com/r/test/comments/del1',
      true
    );

    expect(result.comments).toHaveLength(1);
    expect(result.comments[0]?.author).toBe('[deleted]');
    expect(result.comments[0]?.body).toBe('[deleted comment]');
    expect(result.comments[0]?.replies[0]?.author).toBe('carol');
    expect(result.extractedCommentCount).toBe(1);
  });

  it('priorise les branches OP (jusqu’à depth 4) et préserve la largeur depth 0 + replies sous budget serré', () => {
    const makeReply = (author: string, body: string, score: number, replies: unknown[] = [], isOp = false) => ({
      kind: 't1',
      data: {
        author,
        body,
        score,
        is_submitter: isOp,
        replies: replies.length > 0 ? { data: { children: replies } } : '',
      },
    });

    const deepOpBranch = makeReply('u1', 'Question racine A', 50, [
      makeReply('u2', 'Réponse niv 1', 20, [
        makeReply('u3', 'Réponse niv 2', 10, [
          makeReply('u4', 'Réponse niv 3', 5, [
            makeReply('op_user', 'Précision clé de l’OP à depth 4', 42, [], true),
          ]),
        ]),
      ]),
    ]);

    const noisyFirstThread = makeReply(
      'first_top',
      'Top 1 '.repeat(15).trim(),
      500,
      Array.from({ length: 6 }, (_, i) =>
        makeReply(`rep_${i}`, `Longue réponse ${i} `.repeat(12).trim(), 100 - i)
      )
    );

    const otherTops = Array.from({ length: 5 }, (_, i) =>
      makeReply(`top_${i + 2}`, `Avis distinct ${i + 2} `.repeat(6).trim(), 300 - i * 10, [
        makeReply(`top_${i + 2}_child`, `Contre-argument ${i + 2}`, 80),
      ])
    );

    const payload = [
      {
        data: {
          children: [
            {
              data: {
                title: 'Budget stress test',
                selftext: 'Corps',
                subreddit_name_prefixed: 'r/test',
                author: 'op_user',
                score: 500,
                is_self: true,
                num_comments: 200,
              },
            },
          ],
        },
      },
      {
        data: {
          children: [noisyFirstThread, ...otherTops, deepOpBranch],
        },
      },
    ];

    const result = parseRedditJsonPayload(
      payload,
      'stress1',
      'https://www.reddit.com/r/test/comments/stress1',
      true,
      900
    );

    const topAuthors = result.comments.map((c) => c.author);
    expect(topAuthors).toContain('first_top');
    expect(topAuthors).toContain('top_2');
    expect(topAuthors).toContain('top_3');
    expect(topAuthors).toContain('u1');

    const u1Branch = result.comments.find((c) => c.author === 'u1');
    const opLeaf = u1Branch?.replies[0]?.replies[0]?.replies[0]?.replies[0];
    expect(opLeaf?.isOp).toBe(true);
    expect(opLeaf?.depth).toBe(4);
  });
});

describe('extractFromDom', () => {
  it('extrait le post et les commentaires depuis le DOM Shreddit en repli', () => {
    document.body.innerHTML = `
      <shreddit-post
        post-title="Titre DOM"
        author="op_user"
        score="89"
        subreddit-prefixed-name="r/selfhosted"
        comment-count="4"
      >
        <div property="schema:articleBody">Texte principal du post</div>
      </shreddit-post>
      <shreddit-comment author="commenter1" score="15" depth="0">
        <div slot="comment"><p>Premier commentaire</p></div>
      </shreddit-comment>
      <shreddit-comment author="AutoModerator" score="1" depth="0">
        <div slot="comment"><p>Bot</p></div>
      </shreddit-comment>
    `;

    const result = extractFromDom(
      document,
      'abc',
      'https://www.reddit.com/r/selfhosted/comments/abc',
      true
    );

    expect(result.source).toBe('dom');
    expect(result.title).toBe('Titre DOM');
    expect(result.selftext).toBe('Texte principal du post');
    expect(result.extractedCommentCount).toBe(1);
    expect(result.comments[0]?.body).toBe('Premier commentaire');
  });

  it('gère depth négatif/profond, score décimal FR et isole les commentaires imbriqués', () => {
    document.body.innerHTML = `
      <shreddit-post
        id="t3_edge1"
        post-title="Post Edge"
        score="1,2k"
        content-href="https://sh.reddit.com/gallery/edge1"
      >
        <div property="schema:articleBody">Corps ciblé</div>
      </shreddit-post>
      <shreddit-comment author="bob" score="5" depth="-2">
        <div slot="comment"><p>Parent valide</p></div>
        <shreddit-comment author="carol" score="2" depth="4">
          <div slot="comment"><p>Trop profond</p></div>
        </shreddit-comment>
      </shreddit-comment>
    `;

    const result = extractFromDom(
      document,
      'edge1',
      'https://www.reddit.com/r/france/comments/edge1',
      true
    );

    expect(result.score).toBe(1200);
    expect(result.externalUrl).toBeNull();
    expect(result.comments).toHaveLength(1);
    expect(result.comments[0]?.depth).toBe(0);
    expect(result.comments[0]?.isOp).toBe(false);
    expect(result.comments[0]?.replies).toHaveLength(0);
  });

  it('reconstruit la hiérarchie replies et les squelettes [supprimé] depuis le DOM', () => {
    document.body.innerHTML = `
      <shreddit-post
        id="t3_tree1"
        post-title="Post Arbre DOM"
        author="op_user"
        score="50"
        comment-count="3"
      >
        <div property="schema:articleBody">Texte</div>
      </shreddit-post>
      <shreddit-comment author="[deleted]" score="0" depth="0">
        <div slot="comment"><p>[deleted]</p></div>
        <shreddit-comment author="op_user" score="40" depth="1">
          <div slot="comment"><p>Réponse OP sous parent supprimé</p></div>
        </shreddit-comment>
      </shreddit-comment>
    `;

    const result = extractFromDom(
      document,
      'tree1',
      'https://www.reddit.com/r/france/comments/tree1',
      true
    );

    expect(result.extractedCommentCount).toBe(1);
    expect(result.comments).toHaveLength(1);
    expect(result.comments[0]?.author).toBe('[deleted]');
    expect(result.comments[0]?.replies).toHaveLength(1);
    expect(result.comments[0]?.replies[0]?.isOp).toBe(true);
  });
});
