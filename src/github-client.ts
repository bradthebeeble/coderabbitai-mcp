import {
  GitHubReview,
  GitHubComment,
  GitHubUser,
  GitHubReviewThread,
  GitHubIssueComment,
  GitHubReaction,
} from './types.js';
import { Octokit } from 'octokit';
import { GitHubRateLimiter } from './rate-limiter.js';
import { Logger } from './logger.js';
import { GitHubAPIError, RateLimitError, AuthenticationError, ResourceNotFoundError } from './errors.js';
import { GitHubAPICache } from './cache.js';
// Provide a safe declaration for Node's process to satisfy TypeScript in environments without @types/node loaded
declare const process: { env: Record<string, string | undefined>; };

export interface GitHubPullRequest {
  id: number;
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  user: GitHubUser;
  html_url: string;
  created_at: string;
  updated_at: string;
}

export interface GitHubAPIErrorResponse extends Error {
  status?: number;
  response?: unknown;
}

/**
 * Direct GitHub API client for CodeRabbit MCP server
 * Uses GitHub REST API v4 with Personal Access Token authentication
 */
export class GitHubClient {
  private token: string;
  private baseUrl: string;
  private octokit: Octokit;
  private rateLimiter: GitHubRateLimiter;
  private logger: Logger;
  private cache = GitHubAPICache.getInstance();

  constructor(token?: string, baseUrl: string = 'https://api.github.com') {
    this.token = token || process.env.GITHUB_PAT || '';
    this.baseUrl = baseUrl;
    this.octokit = new Octokit({ auth: this.token, userAgent: 'CodeRabbit-MCP-Server/1.0.0' });
    this.rateLimiter = GitHubRateLimiter.getInstance();
    this.logger = Logger.forModule('GitHubClient');

    if (!this.token) {
      throw new Error('GITHUB_PAT environment variable is required');
    }
  }

  /**
   * Convert Octokit errors to CodeRabbitErrors
   */
  private handleApiError(error: unknown, endpoint: string, method: string): never {
    if (typeof error === 'object' && error !== null) {
      const maybeAny = error as Record<string, unknown>;
      const message = typeof maybeAny.message === 'string' ? maybeAny.message : 'Unknown error';
      const status = typeof maybeAny.status === 'number' ? maybeAny.status : undefined;

      // Check for specific error types
      if (status === 401) {
        throw new AuthenticationError(message, { endpoint, method });
      }
      if (status === 404) {
        throw new ResourceNotFoundError('GitHub resource', endpoint, { method });
      }
      if (status === 429 || message.includes('rate limit')) {
        const resetTime = typeof maybeAny.headers === 'object' && maybeAny.headers
          ? (maybeAny.headers as Record<string, unknown>)['x-ratelimit-reset'] as number | undefined
          : undefined;
        throw new RateLimitError(message, { endpoint, method, resetTime });
      }

      // Generic GitHub API error
      throw new GitHubAPIError(message, status || 500, { endpoint, method });
    }

    throw new GitHubAPIError(String(error), 500, { endpoint, method });
  }

  /**
   * Make an authenticated request to the GitHub API with rate limiting
   */
  private async makeRequest<T>(
    endpoint: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
    body?: Record<string, unknown>,
  ): Promise<T> {
    return this.rateLimiter.executeWithRetry(async () => {
      try {
        this.logger.debug(`Making GitHub API request: ${method} ${endpoint}`);

        let res;
        if (method === 'GET') {
          res = await this.octokit.request(`GET ${endpoint}`);
        } else if (method === 'POST') {
          res = await this.octokit.request(`POST ${endpoint}`, body ?? {});
        } else if (method === 'PUT') {
          res = await this.octokit.request(`PUT ${endpoint}`, body ?? {});
        } else if (method === 'DELETE') {
          res = await this.octokit.request(`DELETE ${endpoint}`, body ?? {});
        } else {
          throw new Error(`Unsupported method: ${method}`);
        }

        // Update rate limiter from response headers
        if (res.headers) {
          this.rateLimiter.updateFromHeaders(res.headers as Record<string, string | undefined>);
        }

        return res.data as T;
      } catch (error) {
        this.handleApiError(error, endpoint, method);
      }
    }, {
      maxRetries: 3,
      initialDelay: 1000,
      maxDelay: 10000,
    });
  }

  /**
   * Execute a GraphQL query against GitHub's API with rate limiting
   */
  private async graphQl<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    return this.rateLimiter.executeWithRetry(async () => {
      try {
        this.logger.debug('Making GitHub GraphQL request');
        const result = await this.octokit.graphql<T>(query, variables);
        return result;
      } catch (error) {
        this.handleApiError(error, 'GraphQL', 'QUERY');
      }
    }, {
      maxRetries: 3,
      initialDelay: 1000,
      maxDelay: 10000,
    });
  }

  /**
   * Get all reviews for a pull request
   */
  async getPullRequestReviews(owner: string, repo: string, pullNumber: number): Promise<GitHubReview[]> {
    const cacheKey = this.cache.generateKey('getPullRequestReviews', owner, repo, pullNumber);

    // Check cache first
    const cached = await this.cache.get<GitHubReview[]>(cacheKey);
    if (cached !== null) {
      this.logger.debug('Cache hit for pull request reviews', { owner, repo, pullNumber });
      return cached;
    }

    const endpoint = `/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`;
    const result = await this.makeRequest<GitHubReview[]>(endpoint);

    // Cache the result
    await this.cache.set(cacheKey, result, 2 * 60 * 1000); // 2 minutes TTL

    return result;
  }

  /**
   * Get all comments for a pull request (review comments)
   */
  async getPullRequestComments(owner: string, repo: string, pullNumber: number): Promise<GitHubComment[]> {
    const cacheKey = this.cache.generateKey('getPullRequestComments', owner, repo, pullNumber);

    const cached = await this.cache.get<GitHubComment[]>(cacheKey);
    if (cached !== null) {
      this.logger.debug('Cache hit for pull request comments', { owner, repo, pullNumber });
      return cached;
    }

    const endpoint = `/repos/${owner}/${repo}/pulls/${pullNumber}/comments`;
    const result = await this.makeRequest<GitHubComment[]>(endpoint);

    await this.cache.set(cacheKey, result, 2 * 60 * 1000); // 2 minutes TTL
    return result;
  }

  /**
   * Get a specific pull request
   */
  async getPullRequest(owner: string, repo: string, pullNumber: number): Promise<GitHubPullRequest> {
    const cacheKey = this.cache.generateKey('getPullRequest', owner, repo, pullNumber);

    const cached = await this.cache.get<GitHubPullRequest>(cacheKey);
    if (cached !== null) {
      this.logger.debug('Cache hit for pull request', { owner, repo, pullNumber });
      return cached;
    }

    const endpoint = `/repos/${owner}/${repo}/pulls/${pullNumber}`;
    const result = await this.makeRequest<GitHubPullRequest>(endpoint);

    await this.cache.set(cacheKey, result, 60 * 1000); // 1 minute TTL for PR details
    return result;
  }

  /**
   * List pull requests for a repository
   */
  async listPullRequests(
    owner: string,
    repo: string,
    options: {
      state?: 'open' | 'closed' | 'all';
      sort?: 'created' | 'updated' | 'popularity';
      direction?: 'asc' | 'desc';
      perPage?: number;
      page?: number;
    } = {},
  ): Promise<GitHubPullRequest[]> {
    const {
      state = 'open',
      sort = 'updated',
      direction = 'desc',
      perPage = 30,
      page = 1,
    } = options;

    const params = new URLSearchParams({
      state,
      sort,
      direction,
      per_page: perPage.toString(),
      page: page.toString(),
    });

    const endpoint = `/repos/${owner}/${repo}/pulls?${params}`;
    return this.makeRequest<GitHubPullRequest[]>(endpoint);
  }

  /**
   * Add a comment to an issue (including pull requests)
   */
  async addIssueComment(
    owner: string,
    repo: string,
    issueNumber: number,
    body: string,
  ): Promise<GitHubIssueComment> {
    const endpoint = `/repos/${owner}/${repo}/issues/${issueNumber}/comments`;
    return this.makeRequest(endpoint, 'POST', { body });
  }

  /**
   * Get a specific comment by ID
   */
  async getComment(owner: string, repo: string, commentId: number): Promise<GitHubComment> {
    const cacheKey = this.cache.generateKey('getComment', owner, repo, commentId);

    const cached = await this.cache.get<GitHubComment>(cacheKey);
    if (cached !== null) {
      this.logger.debug('Cache hit for comment', { owner, repo, commentId });
      return cached;
    }

    const endpoint = `/repos/${owner}/${repo}/pulls/comments/${commentId}`;
    const result = await this.makeRequest<GitHubComment>(endpoint);

    await this.cache.set(cacheKey, result, 5 * 60 * 1000); // 5 minutes TTL
    return result;
  }

  /**
   * React to a comment (add reaction)
   */
  async addReactionToComment(
    owner: string,
    repo: string,
    commentId: number,
    reaction: '+1' | '-1' | 'laugh' | 'confused' | 'heart' | 'hooray' | 'rocket' | 'eyes',
  ): Promise<GitHubReaction> {
    const endpoint = `/repos/${owner}/${repo}/pulls/comments/${commentId}/reactions`;
    return this.makeRequest(endpoint, 'POST', { content: reaction });
  }

  /**
   * Resolve a pull request review conversation
   * This marks the conversation thread as resolved
   *
   * Note: GitHub's REST API doesn't support direct conversation resolution.
   * This method uses a fallback approach with reactions to indicate resolution.
   */
  async resolveReviewConversation(
    owner: string,
    repo: string,
    pullNumber: number,
    commentId: number,
  ): Promise<{ success: true; }> {
    // Find GraphQL threadId by PR + comment databaseId
    try {
      const threadId = await this.getReviewThreadIdByCommentId(owner, repo, pullNumber, commentId);
      if (!threadId) {
        throw new Error('Unable to locate review thread for given comment');
      }

      const mutation = `
        mutation($threadId: ID!) {
          resolveReviewThread(input: { threadId: $threadId }) {
            thread { isResolved }
          }
        }
      `;
      await this.graphQl(mutation, { threadId });
      return { success: true };
    } catch {
      // Fallback: add reaction on the comment
      console.warn('GraphQL resolveReviewThread failed, using reaction fallback');
      await this.addReactionToComment(owner, repo, commentId, '+1');
      return { success: true };
    }
  }

  /**
   * Unresolve a pull request review conversation
   *
   * Note: GitHub's REST API doesn't support direct conversation resolution.
   * This method uses a fallback approach with reactions to indicate unresolving.
   */
  async unresolveReviewConversation(
    owner: string,
    repo: string,
    pullNumber: number,
    commentId: number,
  ): Promise<{ success: true; }> {
    try {
      const threadId = await this.getReviewThreadIdByCommentId(owner, repo, pullNumber, commentId);
      if (!threadId) {
        throw new Error('Unable to locate review thread for given comment');
      }

      const mutation = `
        mutation($threadId: ID!) {
          unresolveReviewThread(input: { threadId: $threadId }) {
            thread { isResolved }
          }
        }
      `;
      await this.graphQl(mutation, { threadId });
      return { success: true };
    } catch {
      console.warn('GraphQL unresolveReviewThread failed, using reaction fallback');
      try {
        await this.addReactionToComment(owner, repo, commentId, 'eyes');
        return { success: true };
      } catch {
        throw new Error('Cannot unresolve conversation: GitHub API does not support this operation via REST API');
      }
    }
  }

  /**
   * Search for a comment across multiple pull requests
   * This is a helper method since GitHub doesn't provide direct comment search
   */
  async findCommentInRecentPRs(
    owner: string,
    repo: string,
    commentId: number,
    maxPRs: number = 20,
  ): Promise<{ comment: GitHubComment; pr: GitHubPullRequest; } | null> {
    try {
      // Get recent PRs
      const prs = await this.listPullRequests(owner, repo, {
        state: 'all',
        sort: 'updated',
        direction: 'desc',
        perPage: maxPRs,
      });

      // Search through each PR for the comment
      for (const pr of prs) {
        try {
          const comments = await this.getPullRequestComments(owner, repo, pr.number);
          const targetComment = comments.find(comment => comment.id === commentId);

          if (targetComment) {
            return { comment: targetComment, pr };
          }
        } catch (error) {
          // Continue searching other PRs if one fails
          console.warn(`Failed to get comments for PR #${pr.number}:`, error);
          continue;
        }
      }

      return null;
    } catch (error) {
      throw new Error(
        `Failed to search for comment ${commentId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Check if the token has required permissions
   */
  async validateToken(): Promise<{ valid: boolean; scopes: string[]; user: string; }> {
    try {
      const response = await this.octokit.request('GET /user');
      const scopesHeader = response.headers['x-oauth-scopes'];
      const scopes = typeof scopesHeader === 'string' && scopesHeader.length > 0
        ? scopesHeader.split(', ').map(s => s.trim())
        : [];
      const user = (response.data as { login?: string; }).login ?? '';
      return { valid: true, scopes, user };
    } catch {
      return { valid: false, scopes: [], user: '' };
    }
  }

  /**
   * Fetch review threads for a pull request with resolution info using GraphQL
   */
  async getPullRequestReviewThreads(
    owner: string,
    repo: string,
    pullNumber: number,
    pageSize: number = 100,
  ): Promise<GitHubReviewThread[]> {
    const query = `
      query($owner: String!, $repo: String!, $prNumber: Int!, $pageSize: Int!) {
        repository(owner: $owner, name: $repo) {
          pullRequest(number: $prNumber) {
            reviewThreads(first: $pageSize) {
              nodes {
                id
                isResolved
                isOutdated
                resolvedBy { login }
                comments(first: 100) { nodes { databaseId url author { login } } }
              }
            }
          }
        }
      }
    `;

    type GraphQLResponse = {
      repository: {
        pullRequest: {
          reviewThreads: { nodes: GitHubReviewThread[]; };
        };
      };
    };

    const data = await this.graphQl<GraphQLResponse>(query, {
      owner,
      repo,
      prNumber: pullNumber,
      pageSize,
    });

    return data.repository.pullRequest.reviewThreads.nodes;
  }

  /**
   * Map a REST review comment id (databaseId) to its GraphQL review thread id for a given PR
   */
  async getReviewThreadIdByCommentId(
    owner: string,
    repo: string,
    pullNumber: number,
    commentId: number,
  ): Promise<string | null> {
    const threads = await this.getPullRequestReviewThreads(owner, repo, pullNumber);
    for (const thread of threads) {
      const hasComment = thread.comments.nodes.some(c => c != null && c.databaseId === commentId);
      if (hasComment) {
        return thread.id;
      }
    }
    return null;
  }
}
