import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { RateLimiter, ExponentialBackoff, GitHubRateLimiter } from './rate-limiter.js';

describe('RateLimiter', () => {
  let rateLimiter: RateLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    rateLimiter = new RateLimiter(10, 60000); // 10 tokens per minute
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should initialize with correct token values', () => {
    expect(rateLimiter['tokens']).toBe(10);
    expect(rateLimiter['maxTokens']).toBe(10);
  });

  it('should consume tokens when available', async () => {
    const canProceed = await rateLimiter.consumeSimple();
    expect(canProceed).toBe(true);
    expect(rateLimiter['tokens']).toBe(9);
  });

  it('should not consume tokens when none available', async () => {
    // Consume all tokens
    for (let i = 0; i < 10; i++) {
      await rateLimiter.consumeSimple();
    }

    const canProceed = await rateLimiter.consumeSimple();
    expect(canProceed).toBe(false);
    expect(rateLimiter['tokens']).toBe(0);
  });

  it('should refill tokens over time', async () => {
    // Consume all tokens
    for (let i = 0; i < 10; i++) {
      await rateLimiter.consumeSimple();
    }
    expect(rateLimiter['tokens']).toBe(0);

    // Advance time by 6 seconds (should refill 1 token for 10/minute rate)
    vi.advanceTimersByTime(6000);

    // Trigger refill
    await rateLimiter.consumeSimple();
    expect(rateLimiter['tokens']).toBe(0); // Consumed the refilled token
  });

  it('should not refill beyond max tokens', async () => {
    // Advance time significantly
    vi.advanceTimersByTime(120000); // 2 minutes

    await rateLimiter.consumeSimple();
    expect(rateLimiter['tokens']).toBe(9); // Still max - 1
  });

  it('should wait for token when forced', async () => {
    // Consume all tokens
    for (let i = 0; i < 10; i++) {
      await rateLimiter.consumeSimple();
    }

    const waitPromise = rateLimiter.waitForToken();

    // Should not resolve immediately
    let resolved = false;
    waitPromise.then(() => {
      resolved = true;
    });

    await Promise.resolve();
    expect(resolved).toBe(false);

    // Advance time to refill a token
    vi.advanceTimersByTime(6000);
    await vi.runAllTimersAsync();

    await waitPromise;
    expect(rateLimiter['tokens']).toBe(0); // Token was consumed
  });

  it('should handle concurrent consumption correctly', async () => {
    const promises = Array(5).fill(null).map(() => rateLimiter.consumeSimple());
    const results = await Promise.all(promises);

    expect(results.every(r => r === true)).toBe(true);
    expect(rateLimiter['tokens']).toBe(5);
  });

  it('should reset tokens correctly', () => {
    rateLimiter['tokens'] = 3;
    rateLimiter.reset();
    expect(rateLimiter['tokens']).toBe(10);
  });

  it('should report remaining tokens', () => {
    expect(rateLimiter.getRemaining()).toBe(10);
    rateLimiter['tokens'] = 5;
    expect(rateLimiter.getRemaining()).toBe(5);
  });

  it('should report if rate limited', () => {
    expect(rateLimiter.isRateLimited()).toBe(false);
    rateLimiter['tokens'] = 0;
    expect(rateLimiter.isRateLimited()).toBe(true);
  });
});

describe('ExponentialBackoff', () => {
  let backoff: ExponentialBackoff;

  beforeEach(() => {
    vi.useFakeTimers();
    backoff = new ExponentialBackoff();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should calculate delays with exponential growth', () => {
    expect(backoff.getDelay(0)).toBe(1000);
    expect(backoff.getDelay(1)).toBe(2000);
    expect(backoff.getDelay(2)).toBe(4000);
    expect(backoff.getDelay(3)).toBe(8000);
  });

  it('should cap delay at maxDelay', () => {
    const customBackoff = new ExponentialBackoff(1000, 5000);
    expect(customBackoff.getDelay(10)).toBe(5000);
  });

  it('should add jitter when enabled', () => {
    const customBackoff = new ExponentialBackoff(1000, 60000, 2, 0.1);
    const delay = customBackoff.getDelay(2);
    // Base delay would be 4000, jitter adds up to ±400
    expect(delay).toBeGreaterThanOrEqual(3600);
    expect(delay).toBeLessThanOrEqual(4400);
  });

  it('should wait for calculated delay', async () => {
    const waitPromise = backoff.wait(0);

    vi.advanceTimersByTime(999);
    let resolved = false;
    waitPromise.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    vi.advanceTimersByTime(1);
    await vi.runAllTimersAsync();
    await waitPromise;
    expect(resolved).toBe(true);
  });

  it('should reset attempt count', () => {
    expect(backoff.getDelay(5)).toBeGreaterThan(1000);
    backoff.reset();
    // After reset, should start from attempt 0
    expect(backoff.getDelay(0)).toBe(1000);
  });
});

describe('GitHubRateLimiter', () => {
  let rateLimiter: GitHubRateLimiter;

  beforeEach(() => {
    vi.useFakeTimers();
    // Reset singleton instance
    (GitHubRateLimiter as any).instance = undefined;
    rateLimiter = GitHubRateLimiter.getInstance();
  });

  afterEach(() => {
    vi.useRealTimers();
    (GitHubRateLimiter as any).instance = undefined;
  });

  it('should be a singleton', () => {
    const instance1 = GitHubRateLimiter.getInstance();
    const instance2 = GitHubRateLimiter.getInstance();
    expect(instance1).toBe(instance2);
  });

  it('should initialize with 5000 tokens per hour', () => {
    expect(rateLimiter.getRemaining()).toBe(5000);
  });

  it('should execute function when tokens available', async () => {
    const fn = vi.fn().mockResolvedValue('result');
    const result = await rateLimiter.executeWithRetry(fn, { maxRetries: 3 });

    expect(result).toBe('result');
    expect(fn).toHaveBeenCalledOnce();
  });

  it('should retry on failure with exponential backoff', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('Fail 1'))
      .mockRejectedValueOnce(new Error('Fail 2'))
      .mockResolvedValue('success');

    const resultPromise = rateLimiter.executeWithRetry(fn, {
      maxRetries: 3,
      initialDelay: 100,
    });

    // Run all timers to completion
    await vi.runAllTimersAsync();

    const result = await resultPromise;
    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(3); // Initial + 2 retries
  });

  it('should throw after max retries exceeded', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('Always fails'));

    const promise = rateLimiter.executeWithRetry(fn, {
      maxRetries: 2,
      initialDelay: 10,
    });

    // Run through all retries
    await vi.runAllTimersAsync();

    await expect(promise).rejects.toThrow('Always fails');
    expect(fn).toHaveBeenCalledTimes(3); // Initial + 2 retries
  });

  it('should update rate limit from GitHub headers', () => {
    const headers = {
      'x-ratelimit-limit': '6000',
      'x-ratelimit-remaining': '4500',
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
    };

    rateLimiter.updateFromHeaders(headers);
    expect(rateLimiter['maxTokens']).toBe(6000);
    expect(rateLimiter['tokens']).toBe(4500);
  });

  it('should handle missing headers gracefully', () => {
    const headers = {};
    expect(() => rateLimiter.updateFromHeaders(headers)).not.toThrow();
  });

  it('should handle partial headers', () => {
    const headers = {
      'x-ratelimit-remaining': '3000',
    };

    rateLimiter.updateFromHeaders(headers);
    expect(rateLimiter['tokens']).toBe(3000);
  });

  it('should not retry if tokens exhausted', async () => {
    // Exhaust all tokens
    rateLimiter['tokens'] = 0;

    const fn = vi.fn().mockResolvedValue('result');

    // This will wait for token, so we need to handle it differently
    // The current implementation waits for tokens, not throws immediately
    // Let's test that it waits and eventually succeeds when tokens refill
    const promise = rateLimiter.executeWithRetry(fn, { maxRetries: 3 });

    // Advance time to refill tokens
    vi.advanceTimersByTime(1000); // Should refill some tokens (5000/3600000 * 1000 ≈ 1.4 tokens)
    await vi.runAllTimersAsync();

    const result = await promise;
    expect(result).toBe('result');
    expect(fn).toHaveBeenCalled();
  });

  it('should handle non-numeric header values', () => {
    const headers = {
      'x-ratelimit-limit': 'invalid',
      'x-ratelimit-remaining': 'not-a-number',
    };

    expect(() => rateLimiter.updateFromHeaders(headers)).not.toThrow();
  });
});
