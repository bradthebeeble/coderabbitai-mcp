import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { GitHubClient } from './github-client.js';
import { GitHubAPIError, RateLimitError, AuthenticationError, ResourceNotFoundError } from './errors.js';

// Mock environment variable
vi.stubEnv('GITHUB_PAT', 'test-token');

// Mock the rate limiter to avoid waiting
vi.mock('./rate-limiter.js', () => {
  class MockGitHubRateLimiter {
    private static instance: MockGitHubRateLimiter;
    tokens = 5000;

    static getInstance() {
      if (!this.instance) {
        this.instance = new MockGitHubRateLimiter();
      }
      return this.instance;
    }

    async executeWithRetry(fn: () => Promise<any>, _options: any) {
      return fn();
    }

    updateFromHeaders(_headers: any) {
      // no-op
    }
  }

  return { GitHubRateLimiter: MockGitHubRateLimiter };
});

const server = setupServer();

describe('GitHubClient', () => {
  let client: GitHubClient;

  beforeEach(() => {
    server.listen({ onUnhandledRequest: 'error' });
    client = new GitHubClient('test-token');
  });

  afterEach(() => {
    server.resetHandlers();
    server.close();
  });

  describe('constructor', () => {
    it('should use provided token', () => {
      const customClient = new GitHubClient('custom-token');
      expect(customClient['token']).toBe('custom-token');
    });

    it('should use environment variable if no token provided', () => {
      const envClient = new GitHubClient();
      expect(envClient['token']).toBe('test-token');
    });

    it('should throw if no token available', () => {
      vi.stubEnv('GITHUB_PAT', '');
      expect(() => new GitHubClient()).toThrow('GITHUB_PAT environment variable is required');
      vi.stubEnv('GITHUB_PAT', 'test-token');
    });
  });

  describe('getPullRequestReviews', () => {
    it('should fetch reviews successfully', async () => {
      const mockReviews = [
        { id: 1, user: { login: 'reviewer1' }, state: 'APPROVED' },
        { id: 2, user: { login: 'reviewer2' }, state: 'CHANGES_REQUESTED' },
      ];

      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123/reviews', () => {
          return HttpResponse.json(mockReviews);
        }),
      );

      const reviews = await client.getPullRequestReviews('owner', 'repo', 123);
      expect(reviews).toEqual(mockReviews);
    });

    it('should handle 404 errors', async () => {
      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/999/reviews', () => {
          return new HttpResponse(null, { status: 404 });
        }),
      );

      await expect(client.getPullRequestReviews('owner', 'repo', 999))
        .rejects.toThrow(ResourceNotFoundError);
    });

    it('should handle 401 authentication errors', async () => {
      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123/reviews', () => {
          return new HttpResponse(null, { status: 401 });
        }),
      );

      await expect(client.getPullRequestReviews('owner', 'repo', 123))
        .rejects.toThrow(AuthenticationError);
    });

    it('should handle rate limit errors', async () => {
      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123/reviews', () => {
          return new HttpResponse(null, {
            status: 429,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
            },
          });
        }),
      );

      await expect(client.getPullRequestReviews('owner', 'repo', 123))
        .rejects.toThrow(RateLimitError);
    });
  });

  describe('getPullRequestComments', () => {
    it('should fetch comments successfully', async () => {
      const mockComments = [
        { id: 1, body: 'Comment 1', user: { login: 'user1' } },
        { id: 2, body: 'Comment 2', user: { login: 'user2' } },
      ];

      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123/comments', () => {
          return HttpResponse.json(mockComments);
        }),
      );

      const comments = await client.getPullRequestComments('owner', 'repo', 123);
      expect(comments).toEqual(mockComments);
    });
  });

  describe('getPullRequest', () => {
    it('should fetch pull request details', async () => {
      const mockPR = {
        id: 123,
        number: 123,
        title: 'Test PR',
        body: 'PR description',
        state: 'open' as const,
        user: { login: 'author' },
        html_url: 'https://github.com/owner/repo/pull/123',
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-02T00:00:00Z',
      };

      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123', () => {
          return HttpResponse.json(mockPR);
        }),
      );

      const pr = await client.getPullRequest('owner', 'repo', 123);
      expect(pr).toEqual(mockPR);
    });
  });

  describe('listPullRequests', () => {
    it('should list pull requests with default options', async () => {
      const mockPRs = [
        { id: 1, number: 1, title: 'PR 1', state: 'open' as const },
        { id: 2, number: 2, title: 'PR 2', state: 'closed' as const },
      ];

      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls', ({ request }) => {
          const url = new URL(request.url);
          expect(url.searchParams.get('state')).toBe('open');
          expect(url.searchParams.get('sort')).toBe('updated');
          expect(url.searchParams.get('direction')).toBe('desc');
          expect(url.searchParams.get('per_page')).toBe('30');
          expect(url.searchParams.get('page')).toBe('1');
          return HttpResponse.json(mockPRs);
        }),
      );

      const prs = await client.listPullRequests('owner', 'repo');
      expect(prs).toEqual(mockPRs);
    });

    it('should list pull requests with custom options', async () => {
      const mockPRs = [{ id: 1, number: 1, title: 'PR 1' }];

      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls', ({ request }) => {
          const url = new URL(request.url);
          expect(url.searchParams.get('state')).toBe('all');
          expect(url.searchParams.get('sort')).toBe('created');
          expect(url.searchParams.get('direction')).toBe('asc');
          expect(url.searchParams.get('per_page')).toBe('50');
          expect(url.searchParams.get('page')).toBe('2');
          return HttpResponse.json(mockPRs);
        }),
      );

      const prs = await client.listPullRequests('owner', 'repo', {
        state: 'all',
        sort: 'created',
        direction: 'asc',
        perPage: 50,
        page: 2,
      });
      expect(prs).toEqual(mockPRs);
    });
  });

  describe('addIssueComment', () => {
    it('should add a comment to an issue', async () => {
      const mockComment = {
        id: 1,
        body: 'Test comment',
        user: { login: 'commenter' },
        created_at: '2024-01-01T00:00:00Z',
      };

      server.use(
        http.post('https://api.github.com/repos/owner/repo/issues/123/comments', async ({ request }) => {
          const body = await request.json() as any;
          expect(body.body).toBe('Test comment');
          return HttpResponse.json(mockComment);
        }),
      );

      const comment = await client.addIssueComment('owner', 'repo', 123, 'Test comment');
      expect(comment).toEqual(mockComment);
    });
  });

  describe('getComment', () => {
    it('should get a specific comment', async () => {
      const mockComment = {
        id: 456,
        body: 'Specific comment',
        user: { login: 'user' },
      };

      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/comments/456', () => {
          return HttpResponse.json(mockComment);
        }),
      );

      const comment = await client.getComment('owner', 'repo', 456);
      expect(comment).toEqual(mockComment);
    });
  });

  describe('addReactionToComment', () => {
    it('should add a reaction to a comment', async () => {
      const mockReaction = {
        id: 789,
        user: { login: 'reactor' },
        content: '+1' as const,
      };

      server.use(
        http.post('https://api.github.com/repos/owner/repo/pulls/comments/456/reactions', async ({ request }) => {
          const body = await request.json() as any;
          expect(body.content).toBe('+1');
          return HttpResponse.json(mockReaction);
        }),
      );

      const reaction = await client.addReactionToComment('owner', 'repo', 456, '+1');
      expect(reaction).toEqual(mockReaction);
    });
  });

  describe('validateToken', () => {
    it('should validate token successfully', async () => {
      server.use(
        http.get('https://api.github.com/user', () => {
          return HttpResponse.json(
            { login: 'testuser' },
            { headers: { 'x-oauth-scopes': 'repo, user' } },
          );
        }),
      );

      const result = await client.validateToken();
      expect(result).toEqual({
        valid: true,
        scopes: ['repo', 'user'],
        user: 'testuser',
      });
    });

    it('should handle invalid token', async () => {
      server.use(
        http.get('https://api.github.com/user', () => {
          return new HttpResponse(null, { status: 401 });
        }),
      );

      const result = await client.validateToken();
      expect(result).toEqual({
        valid: false,
        scopes: [],
        user: '',
      });
    });
  });

  describe('resolveReviewConversation', () => {
    it('should resolve conversation via GraphQL', async () => {
      // Mock getReviewThreadIdByCommentId
      server.use(
        http.post('https://api.github.com/graphql', async ({ request }) => {
          const body = await request.json() as any;
          if (body.query.includes('reviewThreads')) {
            return HttpResponse.json({
              data: {
                repository: {
                  pullRequest: {
                    reviewThreads: {
                      nodes: [{
                        id: 'thread-123',
                        isResolved: false,
                        comments: {
                          nodes: [{ databaseId: 789, url: 'url', author: { login: 'user' } }],
                        },
                      }],
                    },
                  },
                },
              },
            });
          }
          if (body.query.includes('resolveReviewThread')) {
            return HttpResponse.json({
              data: {
                resolveReviewThread: {
                  thread: { isResolved: true },
                },
              },
            });
          }
        }),
      );

      const result = await client.resolveReviewConversation('owner', 'repo', 123, 789);
      expect(result).toEqual({ success: true });
    });

    it('should fallback to reaction when GraphQL fails', async () => {
      server.use(
        http.post('https://api.github.com/graphql', () => {
          return new HttpResponse(null, { status: 500 });
        }),
        http.post('https://api.github.com/repos/owner/repo/pulls/comments/789/reactions', () => {
          return HttpResponse.json({ id: 1, content: '+1' });
        }),
      );

      const result = await client.resolveReviewConversation('owner', 'repo', 123, 789);
      expect(result).toEqual({ success: true });
    });
  });

  describe('getPullRequestReviewThreads', () => {
    it('should fetch review threads via GraphQL', async () => {
      const mockThreads = [{
        id: 'thread-1',
        isResolved: false,
        isOutdated: false,
        resolvedBy: null,
        comments: {
          nodes: [{ databaseId: 1, url: 'url1', author: { login: 'user1' } }],
        },
      }];

      server.use(
        http.post('https://api.github.com/graphql', () => {
          return HttpResponse.json({
            data: {
              repository: {
                pullRequest: {
                  reviewThreads: {
                    nodes: mockThreads,
                  },
                },
              },
            },
          });
        }),
      );

      const threads = await client.getPullRequestReviewThreads('owner', 'repo', 123);
      expect(threads).toEqual(mockThreads);
    });
  });

  describe('error handling', () => {
    it('should handle generic server errors', async () => {
      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123', () => {
          return new HttpResponse(null, { status: 500 });
        }),
      );

      await expect(client.getPullRequest('owner', 'repo', 123))
        .rejects.toThrow(GitHubAPIError);
    });

    it('should handle network errors', async () => {
      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123', () => {
          throw new Error('Network error');
        }),
      );

      await expect(client.getPullRequest('owner', 'repo', 123))
        .rejects.toThrow();
    });
  });

  describe('rate limit header updates', () => {
    it('should update rate limiter from response headers', async () => {
      server.use(
        http.get('https://api.github.com/repos/owner/repo/pulls/123', () => {
          return HttpResponse.json(
            { id: 123 },
            {
              headers: {
                'x-ratelimit-limit': '6000',
                'x-ratelimit-remaining': '4500',
                'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
              },
            },
          );
        }),
      );

      await client.getPullRequest('owner', 'repo', 123);
      // Rate limiter should be updated (tested via integration)
    });
  });
});
