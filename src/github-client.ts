import { GitHubReview, GitHubComment, GitHubUser, GitHubReviewThread, GitHubIssueComment, GitHubReaction } from './types.js';
import { Octokit } from 'octokit';
// Provide a safe declaration for Node's process to satisfy TypeScript in environments without @types/node loaded
declare const process: { env: Record<string, string | undefined> };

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

export interface GitHubAPIError extends Error {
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

  constructor(token?: string, baseUrl: string = 'https://api.github.com') {
    this.token = token || process.env.GITHUB_PAT || '';
    this.baseUrl = baseUrl;
    this.octokit = new Octokit({ auth: this.token, userAgent: 'CodeRabbit-MCP-Server/1.0.0' });

    if (!this.token) {
      throw new Error('GITHUB_PAT environment variable is required');
    }
  }

  /**
   * Normalize Octokit errors and unknown errors into a concise message with optional metadata
   */
  private normalizeError(error: unknown): { message: string; status?: number; documentationUrl?: string; requestId?: string } {
    if (typeof error === 'object' && error !== null) {
      const maybeAny = error as Record<string, unknown>;
      const message = typeof maybeAny.message === 'string' ? maybeAny.message : 'Unknown error';
      const status = typeof maybeAny.status === 'number' ? maybeAny.status : undefined;
      // Octokit RequestError often has 'documentation_url' and 'request' with id
      const documentationUrl = typeof maybeAny.documentation_url === 'string' ? maybeAny.documentation_url : undefined;
      const requestId = typeof maybeAny.request === 'object' && maybeAny.request && typeof (maybeAny.request as Record<string, unknown>).requestId === 'string'
        ? (maybeAny.request as Record<string, unknown>).requestId as string
        : undefined;
      return { message, status, documentationUrl, requestId };
    }
    return { message: String(error) };
  }

  /**
   * Make an authenticated request to the GitHub API
   */
  private async makeRequest<T>(endpoint: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET', body?: Record<string, unknown>): Promise<T> {
    try {
      if (method === 'GET') {
        const res = await this.octokit.request(`GET ${endpoint}`);
        return res.data as T;
      }
      if (method === 'POST') {
        const res = await this.octokit.request(`POST ${endpoint}`, body ?? {});
        return res.data as T;
      }
      if (method === 'PUT') {
        const res = await this.octokit.request(`PUT ${endpoint}`, body ?? {});
        return res.data as T;
      }
      if (method === 'DELETE') {
        const res = await this.octokit.request(`DELETE ${endpoint}`, body ?? {});
        return res.data as T;
      }
      throw new Error(`Unsupported method: ${method}`);
    } catch (error) {
      const info = this.normalizeError(error);
      const suffix = `${info.status ? ` (status ${info.status})` : ''}${info.documentationUrl ? ` docs: ${info.documentationUrl}` : ''}`;
      throw new Error(`[GitHub REST ${method} ${endpoint}] ${info.message}${suffix}`);
    }
  }

  /**
   * Execute a GraphQL query against GitHub's API
   */
  private async graphQl<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    try {
      const result = await this.octokit.graphql<T>(query, variables);
      return result;
    } catch (error) {
      const info = this.normalizeError(error);
      const suffix = `${info.status ? ` (status ${info.status})` : ''}${info.documentationUrl ? ` docs: ${info.documentationUrl}` : ''}`;
      throw new Error(`[GitHub GraphQL] ${info.message}${suffix}`);
    }
  }

  /**
   * Get all reviews for a pull request
   */
  async getPullRequestReviews(owner: string, repo: string, pullNumber: number): Promise<GitHubReview[]> {
    const endpoint = `/repos/${owner}/${repo}/pulls/${pullNumber}/reviews`;
    return this.makeRequest<GitHubReview[]>(endpoint);
  }

  /**
   * Get all comments for a pull request (review comments)
   */
  async getPullRequestComments(owner: string, repo: string, pullNumber: number): Promise<GitHubComment[]> {
    const endpoint = `/repos/${owner}/${repo}/pulls/${pullNumber}/comments`;
    return this.makeRequest<GitHubComment[]>(endpoint);
  }

  /**
   * Get a specific pull request
   */
  async getPullRequest(owner: string, repo: string, pullNumber: number): Promise<GitHubPullRequest> {
    const endpoint = `/repos/${owner}/${repo}/pulls/${pullNumber}`;
    return this.makeRequest<GitHubPullRequest>(endpoint);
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
    } = {}
  ): Promise<GitHubPullRequest[]> {
    const { 
      state = 'open', 
      sort = 'updated', 
      direction = 'desc', 
      perPage = 30,
      page = 1 
    } = options;

    const params = new URLSearchParams({
      state,
      sort,
      direction,
      per_page: perPage.toString(),
      page: page.toString()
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
    body: string
  ): Promise<GitHubIssueComment> {
    const endpoint = `/repos/${owner}/${repo}/issues/${issueNumber}/comments`;
    return this.makeRequest(endpoint, 'POST', { body });
  }

  /**
   * Get a specific comment by ID
   */
  async getComment(owner: string, repo: string, commentId: number): Promise<GitHubComment> {
    const endpoint = `/repos/${owner}/${repo}/pulls/comments/${commentId}`;
    return this.makeRequest<GitHubComment>(endpoint);
  }

  /**
   * React to a comment (add reaction)
   */
  async addReactionToComment(
    owner: string, 
    repo: string, 
    commentId: number, 
    reaction: '+1' | '-1' | 'laugh' | 'confused' | 'heart' | 'hooray' | 'rocket' | 'eyes'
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
    commentId: number
  ): Promise<{ success: true }> {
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
    } catch (_err) {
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
    commentId: number
  ): Promise<{ success: true }> {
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
    } catch (_err) {
      console.warn('GraphQL unresolveReviewThread failed, using reaction fallback');
      try {
        await this.addReactionToComment(owner, repo, commentId, 'eyes');
        return { success: true };
      } catch (error) {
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
    maxPRs: number = 20
  ): Promise<{ comment: GitHubComment; pr: GitHubPullRequest } | null> {
    try {
      // Get recent PRs
      const prs = await this.listPullRequests(owner, repo, {
        state: 'all',
        sort: 'updated',
        direction: 'desc',
        perPage: maxPRs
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
      throw new Error(`Failed to search for comment ${commentId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Check if the token has required permissions
   */
  async validateToken(): Promise<{ valid: boolean; scopes: string[]; user: string }> {
    try {
      const response = await this.octokit.request('GET /user');
      const scopesHeader = response.headers['x-oauth-scopes'];
      const scopes = typeof scopesHeader === 'string' && scopesHeader.length > 0 ? scopesHeader.split(', ').map(s => s.trim()) : [];
      const user = (response.data as { login?: string }).login ?? '';
      return { valid: true, scopes, user };
    } catch (error) {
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
    pageSize: number = 100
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
          reviewThreads: { nodes: GitHubReviewThread[] }
        }
      }
    };

    const data = await this.graphQl<GraphQLResponse>(query, {
      owner,
      repo,
      prNumber: pullNumber,
      pageSize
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
    commentId: number
  ): Promise<string | null> {
    const threads = await this.getPullRequestReviewThreads(owner, repo, pullNumber);
    for (const thread of threads) {
      const hasComment = thread.comments.nodes.some((c) => c != null && c.databaseId === commentId);
      if (hasComment) {
        return thread.id;
      }
    }
    return null;
  }
}