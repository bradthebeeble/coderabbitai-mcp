import { Logger } from './logger.js';

export interface RateLimiterOptions {
  tokensPerInterval: number;
  interval: number; // in milliseconds
  maxRetries?: number;
  initialRetryDelay?: number; // in milliseconds
  maxRetryDelay?: number; // in milliseconds
  backoffMultiplier?: number;
}

export interface RetryOptions {
  maxRetries?: number;
  initialDelay?: number;
  maxDelay?: number;
  backoffMultiplier?: number;
  onRetry?: (attempt: number, delay: number, error: unknown) => void;
}

/**
 * Token bucket rate limiter with exponential backoff support
 */
export class RateLimiter {
  protected tokens: number;
  protected maxTokens: number;
  protected refillRate: number; // tokens per ms
  protected lastRefill: number;
  protected logger: Logger;

  constructor(tokensPerInterval: number, interval: number);
  constructor(options: RateLimiterOptions);
  constructor(tokensPerIntervalOrOptions: number | RateLimiterOptions, interval?: number) {
    if (typeof tokensPerIntervalOrOptions === 'number') {
      this.maxTokens = tokensPerIntervalOrOptions;
      this.tokens = this.maxTokens;
      this.refillRate = this.maxTokens / (interval || 60000);
      this.lastRefill = Date.now();
    } else {
      this.maxTokens = tokensPerIntervalOrOptions.tokensPerInterval;
      this.tokens = this.maxTokens;
      this.refillRate = this.maxTokens / tokensPerIntervalOrOptions.interval;
      this.lastRefill = Date.now();
    }
    this.logger = Logger.forModule('RateLimiter');
  }

  /**
   * Refill tokens based on elapsed time
   */
  private refill(): void {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    const tokensToAdd = elapsed * this.refillRate;

    this.tokens = Math.min(this.maxTokens, this.tokens + tokensToAdd);
    this.lastRefill = now;

    this.logger.debug('Tokens refilled', {
      tokens: this.tokens,
      maxTokens: this.maxTokens,
      tokensAdded: tokensToAdd,
    });
  }

  /**
   * Try to consume tokens, returns true if successful
   */
  tryConsume(count: number = 1): boolean {
    this.refill();

    if (this.tokens >= count) {
      this.tokens -= count;
      this.logger.debug('Tokens consumed', { consumed: count, remaining: this.tokens });
      return true;
    }

    this.logger.debug('Insufficient tokens', { requested: count, available: this.tokens });
    return false;
  }

  /**
   * Wait until tokens are available, then consume them
   */
  async consume(count: number = 1): Promise<void> {
    while (!this.tryConsume(count)) {
      const waitTime = this.getWaitTime(count);
      this.logger.debug('Waiting for tokens', { waitTime, requested: count });
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }
  }

  /**
   * Get the time to wait until tokens are available
   */
  private getWaitTime(count: number): number {
    this.refill();
    const tokensNeeded = count - this.tokens;
    if (tokensNeeded <= 0) return 0;

    return Math.ceil(tokensNeeded / this.refillRate);
  }

  /**
   * Get current token count
   */
  getTokens(): number {
    this.refill();
    return this.tokens;
  }

  /**
   * Reset the rate limiter
   */
  reset(): void {
    this.tokens = this.maxTokens;
    this.lastRefill = Date.now();
    this.logger.debug('Rate limiter reset');
  }

  /**
   * Simple consume for backward compatibility
   */
  async consumeSimple(): Promise<boolean> {
    return this.tryConsume(1);
  }

  /**
   * Wait for a token to become available
   */
  async waitForToken(): Promise<void> {
    await this.consume(1);
  }

  /**
   * Get remaining tokens
   */
  getRemaining(): number {
    this.refill();
    return this.tokens;
  }

  /**
   * Check if rate limited
   */
  isRateLimited(): boolean {
    this.refill();
    return this.tokens < 1;
  }
}

/**
 * Exponential backoff utility for retrying failed operations
 */
export class ExponentialBackoff {
  private logger: Logger;
  private initialDelay: number;
  private maxDelay: number;
  private backoffMultiplier: number;
  private jitterFactor: number;

  constructor(
    initialDelay: number = 1000,
    maxDelay: number = 60000,
    backoffMultiplier: number = 2,
    jitterFactor: number = 0,
  ) {
    this.logger = Logger.forModule('ExponentialBackoff');
    this.initialDelay = initialDelay;
    this.maxDelay = maxDelay;
    this.backoffMultiplier = backoffMultiplier;
    this.jitterFactor = jitterFactor;
  }

  /**
   * Execute a function with exponential backoff retry logic
   */
  async execute<T>(
    fn: () => Promise<T>,
    options: RetryOptions = {},
  ): Promise<T> {
    const {
      maxRetries = 3,
      initialDelay = 1000,
      maxDelay = 30000,
      backoffMultiplier = 2,
      onRetry,
    } = options;

    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await fn();
        if (attempt > 0) {
          this.logger.info('Operation succeeded after retry', { attempt });
        }
        return result;
      } catch (error) {
        lastError = error;

        if (attempt === maxRetries) {
          this.logger.error('Operation failed after all retries', error, {
            attempts: maxRetries + 1,
          });
          break;
        }

        const delay = Math.min(
          initialDelay * Math.pow(backoffMultiplier, attempt),
          maxDelay,
        );

        this.logger.warn(`Operation failed, retrying in ${delay}ms`, {
          attempt: attempt + 1,
          delay,
          error: error instanceof Error ? error.message : String(error),
        });

        if (onRetry) {
          onRetry(attempt + 1, delay, error);
        }

        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  /**
   * Check if an error is retryable
   */
  isRetryable(error: unknown): boolean {
    if (error instanceof Error) {
      // GitHub API rate limit error
      if (error.message.includes('rate limit')) {
        return true;
      }

      // Network errors
      if (
        error.message.includes('ECONNRESET')
        || error.message.includes('ETIMEDOUT')
        || error.message.includes('ENOTFOUND')
      ) {
        return true;
      }

      // HTTP status codes that are retryable
      const statusMatch = error.message.match(/status (\d+)/);
      if (statusMatch) {
        const status = parseInt(statusMatch[1]);
        // Retry on 429 (Too Many Requests), 502 (Bad Gateway), 503 (Service Unavailable), 504 (Gateway Timeout)
        return [429, 502, 503, 504].includes(status);
      }
    }

    return false;
  }

  /**
   * Calculate delay for a given attempt
   */
  getDelay(attempt: number): number {
    const baseDelay = Math.min(
      this.initialDelay * Math.pow(this.backoffMultiplier, attempt),
      this.maxDelay,
    );

    if (this.jitterFactor > 0) {
      const jitter = baseDelay * this.jitterFactor;
      return baseDelay + (Math.random() - 0.5) * 2 * jitter;
    }

    return baseDelay;
  }

  /**
   * Wait for a calculated delay
   */
  async wait(attempt: number): Promise<void> {
    const delay = this.getDelay(attempt);
    await new Promise(resolve => setTimeout(resolve, delay));
  }

  /**
   * Reset the backoff
   */
  reset(): void {
    // No internal state to reset in this implementation
  }
}

/**
 * GitHub-specific rate limiter
 * GitHub API allows 5000 requests per hour for authenticated requests
 */
export class GitHubRateLimiter extends RateLimiter {
  private static instance: GitHubRateLimiter;
  private backoff: ExponentialBackoff;

  constructor() {
    super({
      tokensPerInterval: 5000,
      interval: 60 * 60 * 1000, // 1 hour in milliseconds
    });
    this.backoff = new ExponentialBackoff();
  }

  static getInstance(): GitHubRateLimiter {
    if (!GitHubRateLimiter.instance) {
      GitHubRateLimiter.instance = new GitHubRateLimiter();
    }
    return GitHubRateLimiter.instance;
  }

  /**
   * Execute a GitHub API call with rate limiting and retry logic
   */
  async executeWithRetry<T>(
    fn: () => Promise<T>,
    options: RetryOptions = {},
  ): Promise<T> {
    // Wait for rate limit token
    await this.consume(1);

    // Execute with exponential backoff
    return this.backoff.execute(fn, {
      ...options,
      onRetry: (attempt, delay, error) => {
        // If we hit rate limit, reset our tokens
        if (error instanceof Error && error.message.includes('rate limit')) {
          this.reset();
        }
        options.onRetry?.(attempt, delay, error);
      },
    });
  }

  /**
   * Update rate limit from GitHub response headers
   */
  updateFromHeaders(headers: Record<string, string | undefined>): void {
    const limit = headers['x-ratelimit-limit'];
    const remaining = headers['x-ratelimit-remaining'];
    const reset = headers['x-ratelimit-reset'];

    if (limit !== undefined) {
      const maxTokens = parseInt(limit);
      if (!isNaN(maxTokens)) {
        this.maxTokens = maxTokens;
        this.logger.debug('Updated max tokens from GitHub headers', {
          maxTokens,
        });
      }
    }

    if (remaining !== undefined) {
      const remainingTokens = parseInt(remaining);
      if (!isNaN(remainingTokens)) {
        this.tokens = remainingTokens;
        this.logger.debug('Updated tokens from GitHub headers', {
          remaining: remainingTokens,
        });
      }
    }

    if (reset !== undefined) {
      const resetTime = parseInt(reset) * 1000; // Convert to milliseconds
      if (!isNaN(resetTime)) {
        const now = Date.now();
        if (resetTime > now) {
          this.lastRefill = resetTime;
          this.logger.debug('Updated reset time from GitHub headers', {
            resetTime: new Date(resetTime).toISOString(),
          });
        }
      }
    }
  }
}
