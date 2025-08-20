import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';

/**
 * Base error class for all CodeRabbit MCP errors
 */
export abstract class CodeRabbitError extends Error {
  abstract readonly code: string;
  abstract readonly statusCode: number;
  readonly timestamp: string;
  readonly context?: Record<string, unknown>;

  constructor(message: string, context?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.timestamp = new Date().toISOString();
    this.context = context;
    Error.captureStackTrace(this, this.constructor);
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      statusCode: this.statusCode,
      timestamp: this.timestamp,
      context: this.context,
      stack: this.stack,
    };
  }
}

/**
 * GitHub API related errors
 */
export class GitHubAPIError extends CodeRabbitError {
  readonly code = 'GITHUB_API_ERROR';
  readonly statusCode: number;
  readonly endpoint?: string;
  readonly method?: string;

  constructor(
    message: string,
    statusCode: number = 500,
    context?: {
      endpoint?: string;
      method?: string;
      [key: string]: unknown;
    },
  ) {
    super(message, context);
    this.statusCode = statusCode;
    this.endpoint = context?.endpoint;
    this.method = context?.method;
  }
}

/**
 * Rate limiting error
 */
export class RateLimitError extends CodeRabbitError {
  readonly code = 'RATE_LIMIT_ERROR';
  readonly statusCode = 429;
  readonly resetTime?: Date;
  readonly remaining?: number;

  constructor(
    message: string,
    context?: {
      resetTime?: number;
      remaining?: number;
      [key: string]: unknown;
    },
  ) {
    super(message, context);
    if (context?.resetTime) {
      this.resetTime = new Date(context.resetTime * 1000);
    }
    this.remaining = context?.remaining;
  }
}

/**
 * Authentication error
 */
export class AuthenticationError extends CodeRabbitError {
  readonly code = 'AUTHENTICATION_ERROR';
  readonly statusCode = 401;

  constructor(message: string = 'GitHub authentication failed', context?: Record<string, unknown>) {
    super(message, context);
  }
}

/**
 * Resource not found error
 */
export class ResourceNotFoundError extends CodeRabbitError {
  readonly code = 'RESOURCE_NOT_FOUND';
  readonly statusCode = 404;
  readonly resourceType?: string;
  readonly resourceId?: string | number;

  constructor(
    resourceType: string,
    resourceId?: string | number,
    context?: Record<string, unknown>,
  ) {
    const message = resourceId
      ? `${resourceType} with ID ${resourceId} not found`
      : `${resourceType} not found`;
    super(message, context);
    this.resourceType = resourceType;
    this.resourceId = resourceId;
  }
}

/**
 * Validation error for input parameters
 */
export class ValidationError extends CodeRabbitError {
  readonly code = 'VALIDATION_ERROR';
  readonly statusCode = 400;
  readonly field?: string;
  readonly value?: unknown;

  constructor(
    message: string,
    field?: string,
    value?: unknown,
    context?: Record<string, unknown>,
  ) {
    super(message, { ...context, field, value });
    this.field = field;
    this.value = value;
  }
}

/**
 * CodeRabbit specific errors
 */
export class CodeRabbitNotFoundError extends ResourceNotFoundError {
  constructor(pullNumber: number, context?: Record<string, unknown>) {
    super('CodeRabbit review', pullNumber, context);
  }
}

/**
 * Operation timeout error
 */
export class TimeoutError extends CodeRabbitError {
  readonly code = 'TIMEOUT_ERROR';
  readonly statusCode = 504;
  readonly operation?: string;
  readonly timeout?: number;

  constructor(
    operation: string,
    timeout?: number,
    context?: Record<string, unknown>,
  ) {
    const message = timeout
      ? `Operation '${operation}' timed out after ${timeout}ms`
      : `Operation '${operation}' timed out`;
    super(message, context);
    this.operation = operation;
    this.timeout = timeout;
  }
}

/**
 * Network error
 */
export class NetworkError extends CodeRabbitError {
  readonly code = 'NETWORK_ERROR';
  readonly statusCode = 503;
  readonly originalError?: Error;

  constructor(
    message: string,
    originalError?: Error,
    context?: Record<string, unknown>,
  ) {
    super(message, context);
    this.originalError = originalError;
  }
}

/**
 * Configuration error
 */
export class ConfigurationError extends CodeRabbitError {
  readonly code = 'CONFIGURATION_ERROR';
  readonly statusCode = 500;
  readonly configKey?: string;

  constructor(
    message: string,
    configKey?: string,
    context?: Record<string, unknown>,
  ) {
    super(message, { ...context, configKey });
    this.configKey = configKey;
  }
}

/**
 * Error mapper to convert various errors to MCP errors
 */
export class ErrorMapper {
  /**
   * Convert any error to an appropriate MCP ErrorCode
   */
  static toMcpErrorCode(error: unknown): ErrorCode {
    if (error instanceof AuthenticationError) {
      return ErrorCode.InvalidRequest;
    }
    if (error instanceof ValidationError) {
      return ErrorCode.InvalidParams;
    }
    if (error instanceof ResourceNotFoundError) {
      return ErrorCode.MethodNotFound;
    }
    if (error instanceof RateLimitError) {
      return ErrorCode.InternalError;
    }
    if (error instanceof TimeoutError) {
      return ErrorCode.RequestTimeout;
    }
    if (error instanceof NetworkError) {
      return ErrorCode.InternalError;
    }
    return ErrorCode.InternalError;
  }

  /**
   * Convert any error to a CodeRabbitError
   */
  static toCodeRabbitError(error: unknown): CodeRabbitError {
    // Already a CodeRabbitError
    if (error instanceof CodeRabbitError) {
      return error;
    }

    // Standard Error
    if (error instanceof Error) {
      // Check for specific error patterns
      if (error.message.includes('rate limit')) {
        return new RateLimitError(error.message);
      }
      if (error.message.includes('401') || error.message.includes('unauthorized')) {
        return new AuthenticationError(error.message);
      }
      if (error.message.includes('404') || error.message.includes('not found')) {
        return new ResourceNotFoundError('Resource', undefined, { originalMessage: error.message });
      }
      if (error.message.includes('ECONNREFUSED') || error.message.includes('ENOTFOUND')) {
        return new NetworkError(error.message, error);
      }
      if (error.message.includes('timeout')) {
        return new TimeoutError('Operation', undefined, { originalMessage: error.message });
      }

      // Generic GitHub API error
      if (error.message.includes('GitHub')) {
        return new GitHubAPIError(error.message);
      }
    }

    // Unknown error
    return new class extends CodeRabbitError {
      readonly code = 'UNKNOWN_ERROR';
      readonly statusCode = 500;
    }(String(error));
  }

  /**
   * Create a user-friendly error message
   */
  static toUserMessage(error: unknown): string {
    if (error instanceof RateLimitError) {
      const resetInfo = error.resetTime
        ? ` Rate limit resets at ${error.resetTime.toLocaleTimeString()}.`
        : '';
      return `GitHub API rate limit exceeded.${resetInfo} Please try again later.`;
    }

    if (error instanceof AuthenticationError) {
      return 'GitHub authentication failed. Please check your personal access token.';
    }

    if (error instanceof ResourceNotFoundError) {
      return `${error.resourceType || 'Resource'} not found. Please verify the information and try again.`;
    }

    if (error instanceof ValidationError) {
      return error.field
        ? `Invalid value for ${error.field}: ${error.message}`
        : `Invalid input: ${error.message}`;
    }

    if (error instanceof TimeoutError) {
      return `The operation took too long to complete. Please try again.`;
    }

    if (error instanceof NetworkError) {
      return 'Network error occurred. Please check your connection and try again.';
    }

    if (error instanceof ConfigurationError) {
      return `Configuration error: ${error.message}`;
    }

    if (error instanceof Error) {
      return error.message;
    }

    return 'An unexpected error occurred. Please try again.';
  }

  /**
   * Check if an error is retryable
   */
  static isRetryable(error: unknown): boolean {
    if (
      error instanceof RateLimitError
      || error instanceof TimeoutError
      || error instanceof NetworkError
    ) {
      return true;
    }

    if (error instanceof GitHubAPIError) {
      // Retry on server errors (5xx)
      return error.statusCode >= 500 && error.statusCode < 600;
    }

    return false;
  }
}
