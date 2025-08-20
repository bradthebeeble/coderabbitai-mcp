import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getCoderabbitReviews } from './get-reviews';
import { GitHubClient } from '../github-client';
import { GitHubReview } from '../types';

// Mock the GitHubClient
vi.mock('../github-client');

describe('getCoderabbitReviews', () => {
  let mockGitHubClient: GitHubClient;

  beforeEach(() => {
    mockGitHubClient = new GitHubClient();
    vi.clearAllMocks();
  });

  describe('Input Validation', () => {
    it('should throw error for missing owner', async () => {
      const input = {
        owner: '',
        repo: 'test-repo',
        pullNumber: 1,
      };

      await expect(getCoderabbitReviews(input, mockGitHubClient))
        .rejects
        .toThrow('Repository owner is required');
    });

    it('should throw error for missing repo', async () => {
      const input = {
        owner: 'test-owner',
        repo: '',
        pullNumber: 1,
      };

      await expect(getCoderabbitReviews(input, mockGitHubClient))
        .rejects
        .toThrow('Repository name is required');
    });

    it('should throw error for invalid pull number', async () => {
      const input = {
        owner: 'test-owner',
        repo: 'test-repo',
        pullNumber: -1,
      };

      await expect(getCoderabbitReviews(input, mockGitHubClient))
        .rejects
        .toThrow('Pull request number must be positive');
    });
  });

  describe('Review Filtering and Processing', () => {
    it('should filter and return only CodeRabbit reviews', async () => {
      const mockReviews: GitHubReview[] = [
        {
          id: 1,
          node_id: 'node1',
          user: {
            login: 'coderabbitai[bot]',
            id: 123,
            node_id: 'user1',
            avatar_url: 'https://example.com/avatar',
            html_url: 'https://example.com/user',
            type: 'Bot',
            site_admin: false,
          },
          body: '**Actionable comments posted: 2**\n\n📜 Review details\nTest summary',
          submitted_at: '2024-01-01T00:00:00Z',
          commit_id: 'abc123',
          html_url: 'https://example.com/review/1',
          pull_request_url: 'https://example.com/pr/1',
          state: 'COMMENTED',
          author_association: 'NONE',
        },
        {
          id: 2,
          node_id: 'node2',
          user: {
            login: 'human-reviewer',
            id: 456,
            node_id: 'user2',
            avatar_url: 'https://example.com/avatar2',
            html_url: 'https://example.com/user2',
            type: 'User',
            site_admin: false,
          },
          body: 'Regular review comment',
          submitted_at: '2024-01-01T01:00:00Z',
          commit_id: 'def456',
          html_url: 'https://example.com/review/2',
          pull_request_url: 'https://example.com/pr/1',
          state: 'APPROVED',
          author_association: 'CONTRIBUTOR',
        },
      ];

      vi.spyOn(mockGitHubClient, 'getPullRequestReviews')
        .mockResolvedValue(mockReviews);

      const result = await getCoderabbitReviews(
        { owner: 'test', repo: 'repo', pullNumber: 1 },
        mockGitHubClient,
      );

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(1);
      expect(result[0].actionable_comments).toBe(2);
      expect(result[0].summary).toBe('Test summary');
    });

    it('should parse review body correctly', async () => {
      const mockReview: GitHubReview = {
        id: 1,
        node_id: 'node1',
        user: {
          login: 'coderabbitai[bot]',
          id: 123,
          node_id: 'user1',
          avatar_url: 'https://example.com/avatar',
          html_url: 'https://example.com/user',
          type: 'Bot',
          site_admin: false,
        },
        body: `**Actionable comments posted: 3**

♻️ Duplicate comments (1)

🧹 Nitpick comments (2)

📜 Review details
**Configuration:** CodeRabbit
**Profile:** Strict

<details>
<summary>📝 Potential Issue</summary>
<blockquote>

Missing error handling

🤖 Prompt for AI Agents
\`\`\`
Add try-catch block
\`\`\`

📝 Committable suggestion
\`\`\`suggestion
try { /* code */ } catch (e) { /* handle */ }
\`\`\`

</blockquote>
</details>`,
        submitted_at: '2024-01-01T00:00:00Z',
        commit_id: 'abc123',
        html_url: 'https://example.com/review/1',
        pull_request_url: 'https://example.com/pr/1',
        state: 'COMMENTED',
        author_association: 'NONE',
      };

      vi.spyOn(mockGitHubClient, 'getPullRequestReviews')
        .mockResolvedValue([mockReview]);

      const result = await getCoderabbitReviews(
        { owner: 'test', repo: 'repo', pullNumber: 1 },
        mockGitHubClient,
      );

      expect(result[0].actionable_comments).toBe(3);
      expect(result[0].body).toContain('Actionable comments posted: 3');
      expect(result[0].summary).toContain('Configuration:** CodeRabbit');
    });

    it('should return empty array when no CodeRabbit reviews found', async () => {
      const mockReviews: GitHubReview[] = [
        {
          id: 1,
          node_id: 'node1',
          user: {
            login: 'human-reviewer',
            id: 456,
            node_id: 'user2',
            avatar_url: 'https://example.com/avatar',
            html_url: 'https://example.com/user',
            type: 'User',
            site_admin: false,
          },
          body: 'Human review',
          submitted_at: '2024-01-01T00:00:00Z',
          commit_id: 'abc123',
          html_url: 'https://example.com/review/1',
          pull_request_url: 'https://example.com/pr/1',
          state: 'APPROVED',
          author_association: 'MEMBER',
        },
      ];

      vi.spyOn(mockGitHubClient, 'getPullRequestReviews')
        .mockResolvedValue(mockReviews);

      const result = await getCoderabbitReviews(
        { owner: 'test', repo: 'repo', pullNumber: 1 },
        mockGitHubClient,
      );

      expect(result).toHaveLength(0);
    });
  });

  describe('Error Handling', () => {
    it('should wrap GitHub client errors appropriately', async () => {
      vi.spyOn(mockGitHubClient, 'getPullRequestReviews')
        .mockRejectedValue(new Error('GitHub API error'));

      await expect(getCoderabbitReviews(
        { owner: 'test', repo: 'repo', pullNumber: 1 },
        mockGitHubClient,
      )).rejects.toThrow('Failed to get CodeRabbit reviews: GitHub API error');
    });

    it('should handle non-Error throws', async () => {
      vi.spyOn(mockGitHubClient, 'getPullRequestReviews')
        .mockRejectedValue('String error');

      await expect(getCoderabbitReviews(
        { owner: 'test', repo: 'repo', pullNumber: 1 },
        mockGitHubClient,
      )).rejects.toThrow('Failed to get CodeRabbit reviews: String error');
    });
  });

  describe('Edge Cases', () => {
    it('should handle review with no actionable comments', async () => {
      const mockReview: GitHubReview = {
        id: 1,
        node_id: 'node1',
        user: {
          login: 'coderabbitai[bot]',
          id: 123,
          node_id: 'user1',
          avatar_url: 'https://example.com/avatar',
          html_url: 'https://example.com/user',
          type: 'Bot',
          site_admin: false,
        },
        body: 'No actionable comments found',
        submitted_at: '2024-01-01T00:00:00Z',
        commit_id: 'abc123',
        html_url: 'https://example.com/review/1',
        pull_request_url: 'https://example.com/pr/1',
        state: 'COMMENTED',
        author_association: 'NONE',
      };

      vi.spyOn(mockGitHubClient, 'getPullRequestReviews')
        .mockResolvedValue([mockReview]);

      const result = await getCoderabbitReviews(
        { owner: 'test', repo: 'repo', pullNumber: 1 },
        mockGitHubClient,
      );

      expect(result[0].actionable_comments).toBe(0);
    });

    it('should handle malformed review body gracefully', async () => {
      const mockReview: GitHubReview = {
        id: 1,
        node_id: 'node1',
        user: {
          login: 'coderabbitai[bot]',
          id: 123,
          node_id: 'user1',
          avatar_url: 'https://example.com/avatar',
          html_url: 'https://example.com/user',
          type: 'Bot',
          site_admin: false,
        },
        body: '',
        submitted_at: '2024-01-01T00:00:00Z',
        commit_id: 'abc123',
        html_url: 'https://example.com/review/1',
        pull_request_url: 'https://example.com/pr/1',
        state: 'COMMENTED',
        author_association: 'NONE',
      };

      vi.spyOn(mockGitHubClient, 'getPullRequestReviews')
        .mockResolvedValue([mockReview]);

      const result = await getCoderabbitReviews(
        { owner: 'test', repo: 'repo', pullNumber: 1 },
        mockGitHubClient,
      );

      expect(result[0].actionable_comments).toBe(0);
      expect(result[0].summary).toBe('');
    });
  });
});
