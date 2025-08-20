import { describe, it, expect } from 'vitest';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import {
  CodeRabbitError,
  GitHubAPIError,
  RateLimitError,
  AuthenticationError,
  ResourceNotFoundError,
  ValidationError,
  CodeRabbitNotFoundError,
  TimeoutError,
  NetworkError,
  ConfigurationError,
  ErrorMapper,
} from './errors.js';

describe('CodeRabbitError', () => {
  it('should capture context and timestamp', () => {
    class TestError extends CodeRabbitError {
      readonly code = 'TEST_ERROR';
      readonly statusCode = 500;
    }

    const error = new TestError('Test message', { key: 'value' });
    expect(error.message).toBe('Test message');
    expect(error.name).toBe('TestError');
    expect(error.context).toEqual({ key: 'value' });
    expect(error.timestamp).toBeDefined();
    expect(error.stack).toBeDefined();
  });

  it('should serialize to JSON', () => {
    class TestError extends CodeRabbitError {
      readonly code = 'TEST_ERROR';
      readonly statusCode = 500;
    }

    const error = new TestError('Test message', { key: 'value' });
    const json = error.toJSON();

    expect(json).toMatchObject({
      name: 'TestError',
      code: 'TEST_ERROR',
      message: 'Test message',
      statusCode: 500,
      context: { key: 'value' },
    });
    expect(json.timestamp).toBeDefined();
    expect(json.stack).toBeDefined();
  });
});

describe('GitHubAPIError', () => {
  it('should store endpoint and method', () => {
    const error = new GitHubAPIError('API failed', 502, {
      endpoint: '/repos/owner/repo',
      method: 'GET',
    });

    expect(error.code).toBe('GITHUB_API_ERROR');
    expect(error.statusCode).toBe(502);
    expect(error.endpoint).toBe('/repos/owner/repo');
    expect(error.method).toBe('GET');
  });

  it('should default to 500 status code', () => {
    const error = new GitHubAPIError('API failed');
    expect(error.statusCode).toBe(500);
  });
});

describe('RateLimitError', () => {
  it('should convert reset time to Date', () => {
    const resetTime = Math.floor(Date.now() / 1000) + 3600;
    const error = new RateLimitError('Rate limited', {
      resetTime,
      remaining: 0,
    });

    expect(error.code).toBe('RATE_LIMIT_ERROR');
    expect(error.statusCode).toBe(429);
    expect(error.resetTime).toBeInstanceOf(Date);
    expect(error.remaining).toBe(0);
  });

  it('should handle missing reset time', () => {
    const error = new RateLimitError('Rate limited');
    expect(error.resetTime).toBeUndefined();
  });
});

describe('AuthenticationError', () => {
  it('should have correct code and status', () => {
    const error = new AuthenticationError();
    expect(error.code).toBe('AUTHENTICATION_ERROR');
    expect(error.statusCode).toBe(401);
    expect(error.message).toBe('GitHub authentication failed');
  });

  it('should accept custom message', () => {
    const error = new AuthenticationError('Custom auth error');
    expect(error.message).toBe('Custom auth error');
  });
});

describe('ResourceNotFoundError', () => {
  it('should format message with resource ID', () => {
    const error = new ResourceNotFoundError('Pull Request', 123);
    expect(error.code).toBe('RESOURCE_NOT_FOUND');
    expect(error.statusCode).toBe(404);
    expect(error.message).toBe('Pull Request with ID 123 not found');
    expect(error.resourceType).toBe('Pull Request');
    expect(error.resourceId).toBe(123);
  });

  it('should format message without resource ID', () => {
    const error = new ResourceNotFoundError('Repository');
    expect(error.message).toBe('Repository not found');
    expect(error.resourceId).toBeUndefined();
  });
});

describe('ValidationError', () => {
  it('should store field and value', () => {
    const error = new ValidationError('Invalid input', 'email', 'not-an-email');
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.statusCode).toBe(400);
    expect(error.field).toBe('email');
    expect(error.value).toBe('not-an-email');
  });
});

describe('CodeRabbitNotFoundError', () => {
  it('should format message for pull request', () => {
    const error = new CodeRabbitNotFoundError(42);
    expect(error.message).toBe('CodeRabbit review with ID 42 not found');
    expect(error.resourceType).toBe('CodeRabbit review');
  });
});

describe('TimeoutError', () => {
  it('should format message with timeout duration', () => {
    const error = new TimeoutError('API call', 5000);
    expect(error.code).toBe('TIMEOUT_ERROR');
    expect(error.statusCode).toBe(504);
    expect(error.message).toBe("Operation 'API call' timed out after 5000ms");
    expect(error.operation).toBe('API call');
    expect(error.timeout).toBe(5000);
  });

  it('should format message without timeout duration', () => {
    const error = new TimeoutError('API call');
    expect(error.message).toBe("Operation 'API call' timed out");
  });
});

describe('NetworkError', () => {
  it('should store original error', () => {
    const originalError = new Error('Connection refused');
    const error = new NetworkError('Network failed', originalError);
    expect(error.code).toBe('NETWORK_ERROR');
    expect(error.statusCode).toBe(503);
    expect(error.originalError).toBe(originalError);
  });
});

describe('ConfigurationError', () => {
  it('should store config key', () => {
    const error = new ConfigurationError('Invalid config', 'github.token');
    expect(error.code).toBe('CONFIGURATION_ERROR');
    expect(error.statusCode).toBe(500);
    expect(error.configKey).toBe('github.token');
  });
});

describe('ErrorMapper', () => {
  describe('toMcpErrorCode', () => {
    it('should map authentication errors', () => {
      const error = new AuthenticationError();
      expect(ErrorMapper.toMcpErrorCode(error)).toBe(ErrorCode.InvalidRequest);
    });

    it('should map validation errors', () => {
      const error = new ValidationError('Invalid');
      expect(ErrorMapper.toMcpErrorCode(error)).toBe(ErrorCode.InvalidParams);
    });

    it('should map not found errors', () => {
      const error = new ResourceNotFoundError('Resource');
      expect(ErrorMapper.toMcpErrorCode(error)).toBe(ErrorCode.MethodNotFound);
    });

    it('should map rate limit errors', () => {
      const error = new RateLimitError('Limited');
      expect(ErrorMapper.toMcpErrorCode(error)).toBe(ErrorCode.InternalError);
    });

    it('should map timeout errors', () => {
      const error = new TimeoutError('Operation');
      expect(ErrorMapper.toMcpErrorCode(error)).toBe(ErrorCode.RequestTimeout);
    });

    it('should map network errors', () => {
      const error = new NetworkError('Failed');
      expect(ErrorMapper.toMcpErrorCode(error)).toBe(ErrorCode.InternalError);
    });

    it('should default to internal error', () => {
      const error = new Error('Unknown');
      expect(ErrorMapper.toMcpErrorCode(error)).toBe(ErrorCode.InternalError);
    });
  });

  describe('toCodeRabbitError', () => {
    it('should return existing CodeRabbitError unchanged', () => {
      const error = new GitHubAPIError('Test');
      expect(ErrorMapper.toCodeRabbitError(error)).toBe(error);
    });

    it('should detect rate limit errors by message', () => {
      const error = new Error('API rate limit exceeded');
      const mapped = ErrorMapper.toCodeRabbitError(error);
      expect(mapped).toBeInstanceOf(RateLimitError);
    });

    it('should detect authentication errors by message', () => {
      const error = new Error('401 unauthorized');
      const mapped = ErrorMapper.toCodeRabbitError(error);
      expect(mapped).toBeInstanceOf(AuthenticationError);
    });

    it('should detect not found errors by message', () => {
      const error = new Error('404 not found');
      const mapped = ErrorMapper.toCodeRabbitError(error);
      expect(mapped).toBeInstanceOf(ResourceNotFoundError);
    });

    it('should detect network errors by message', () => {
      const error = new Error('ECONNREFUSED');
      const mapped = ErrorMapper.toCodeRabbitError(error);
      expect(mapped).toBeInstanceOf(NetworkError);
    });

    it('should detect timeout errors by message', () => {
      const error = new Error('Request timeout');
      const mapped = ErrorMapper.toCodeRabbitError(error);
      expect(mapped).toBeInstanceOf(TimeoutError);
    });

    it('should detect GitHub API errors by message', () => {
      const error = new Error('GitHub API error');
      const mapped = ErrorMapper.toCodeRabbitError(error);
      expect(mapped).toBeInstanceOf(GitHubAPIError);
    });

    it('should handle unknown errors', () => {
      const error = 'String error';
      const mapped = ErrorMapper.toCodeRabbitError(error);
      expect(mapped.code).toBe('UNKNOWN_ERROR');
      expect(mapped.message).toBe('String error');
    });
  });

  describe('toUserMessage', () => {
    it('should format rate limit message with reset time', () => {
      const resetTime = new Date(Date.now() + 3600000);
      const error = new RateLimitError('Limited', { resetTime: resetTime.getTime() / 1000 });
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toContain('GitHub API rate limit exceeded');
      expect(message).toContain('Rate limit resets at');
    });

    it('should format rate limit message without reset time', () => {
      const error = new RateLimitError('Limited');
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('GitHub API rate limit exceeded. Please try again later.');
    });

    it('should format authentication message', () => {
      const error = new AuthenticationError();
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('GitHub authentication failed. Please check your personal access token.');
    });

    it('should format not found message', () => {
      const error = new ResourceNotFoundError('Pull Request', 123);
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('Pull Request not found. Please verify the information and try again.');
    });

    it('should format validation message with field', () => {
      const error = new ValidationError('Must be positive', 'pullNumber', -1);
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('Invalid value for pullNumber: Must be positive');
    });

    it('should format validation message without field', () => {
      const error = new ValidationError('Invalid input');
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('Invalid input: Invalid input');
    });

    it('should format timeout message', () => {
      const error = new TimeoutError('API call');
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('The operation took too long to complete. Please try again.');
    });

    it('should format network message', () => {
      const error = new NetworkError('Connection failed');
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('Network error occurred. Please check your connection and try again.');
    });

    it('should format configuration message', () => {
      const error = new ConfigurationError('Missing token');
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('Configuration error: Missing token');
    });

    it('should use error message for standard errors', () => {
      const error = new Error('Something went wrong');
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('Something went wrong');
    });

    it('should provide generic message for unknown errors', () => {
      const error = { strange: 'object' };
      const message = ErrorMapper.toUserMessage(error);
      expect(message).toBe('An unexpected error occurred. Please try again.');
    });
  });

  describe('isRetryable', () => {
    it('should mark rate limit errors as retryable', () => {
      const error = new RateLimitError('Limited');
      expect(ErrorMapper.isRetryable(error)).toBe(true);
    });

    it('should mark timeout errors as retryable', () => {
      const error = new TimeoutError('Operation');
      expect(ErrorMapper.isRetryable(error)).toBe(true);
    });

    it('should mark network errors as retryable', () => {
      const error = new NetworkError('Failed');
      expect(ErrorMapper.isRetryable(error)).toBe(true);
    });

    it('should mark 5xx GitHub API errors as retryable', () => {
      const error = new GitHubAPIError('Server error', 503);
      expect(ErrorMapper.isRetryable(error)).toBe(true);
    });

    it('should not mark 4xx GitHub API errors as retryable', () => {
      const error = new GitHubAPIError('Bad request', 400);
      expect(ErrorMapper.isRetryable(error)).toBe(false);
    });

    it('should not mark authentication errors as retryable', () => {
      const error = new AuthenticationError();
      expect(ErrorMapper.isRetryable(error)).toBe(false);
    });

    it('should not mark validation errors as retryable', () => {
      const error = new ValidationError('Invalid');
      expect(ErrorMapper.isRetryable(error)).toBe(false);
    });

    it('should not mark unknown errors as retryable', () => {
      const error = new Error('Unknown');
      expect(ErrorMapper.isRetryable(error)).toBe(false);
    });
  });
});
