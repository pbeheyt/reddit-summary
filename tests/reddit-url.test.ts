import { describe, expect, it } from 'vitest';
import { isNonFeedRedditPath, parseRedditPostUrl } from '@/lib/reddit-url';

describe('parseRedditPostUrl', () => {
  it('accepte www, sh et reddit nu sur /r/, /u/ et /user/', () => {
    expect(
      parseRedditPostUrl('https://www.reddit.com/r/france/comments/AbC123/titre/')
    ).toEqual({
      postId: 'abc123',
      canonicalUrl: 'https://www.reddit.com/r/france/comments/abc123',
    });

    expect(
      parseRedditPostUrl('https://sh.reddit.com/u/alice/comments/xyz99?tl=fr')
    ).toEqual({
      postId: 'xyz99',
      canonicalUrl: 'https://sh.reddit.com/u/alice/comments/xyz99',
    });

    expect(
      parseRedditPostUrl('https://reddit.com/user/bob/comments/p77/post')
    ).toEqual({
      postId: 'p77',
      canonicalUrl: 'https://reddit.com/user/bob/comments/p77',
    });
  });

  it('rejette les protocoles non HTTP(S), ports exotiques, old.reddit.com et URLs invalides', () => {
    expect(
      parseRedditPostUrl('ftp://www.reddit.com/r/france/comments/abc123/test/')
    ).toBeNull();
    expect(
      parseRedditPostUrl('https://www.reddit.com:8443/r/france/comments/abc123/test/')
    ).toBeNull();
    expect(
      parseRedditPostUrl('https://old.reddit.com/r/france/comments/abc123/test/')
    ).toBeNull();
    expect(parseRedditPostUrl('not a url')).toBeNull();
  });
});

describe('isNonFeedRedditPath', () => {
  it('identifie les pages utilitaires hors feed', () => {
    expect(isNonFeedRedditPath('/settings/account')).toBe(true);
    expect(isNonFeedRedditPath('/submit')).toBe(true);
    expect(isNonFeedRedditPath('/chat')).toBe(true);
    expect(isNonFeedRedditPath('/')).toBe(false);
    expect(isNonFeedRedditPath('/r/programming/')).toBe(false);
  });
});
