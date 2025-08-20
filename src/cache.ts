import { Logger } from './logger.js';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

export interface CacheEntry<T> {
  value: T;
  timestamp: number;
  ttl: number;
  key: string;
}

export interface CacheOptions {
  defaultTTL?: number; // milliseconds
  maxMemoryItems?: number;
  persistentCacheDir?: string;
  namespace?: string;
}

/**
 * Multi-level cache implementation with in-memory and persistent storage
 * Level 1: In-memory LRU cache for fast access
 * Level 2: File system cache for persistence across restarts
 */
export class MultiLevelCache {
  private memoryCache: Map<string, CacheEntry<any>>;
  private accessOrder: string[];
  private logger: Logger;
  private defaultTTL: number;
  private maxMemoryItems: number;
  private cacheDir: string;
  private namespace: string;

  constructor(options: CacheOptions = {}) {
    this.memoryCache = new Map();
    this.accessOrder = [];
    this.logger = Logger.forModule('MultiLevelCache');
    this.defaultTTL = options.defaultTTL || 5 * 60 * 1000; // 5 minutes default
    this.maxMemoryItems = options.maxMemoryItems || 100;
    this.namespace = options.namespace || 'coderabbit-mcp';
    this.cacheDir = options.persistentCacheDir || join(tmpdir(), this.namespace, 'cache');

    // Ensure cache directory exists
    this.ensureCacheDir().catch(err => {
      this.logger.error('Failed to create cache directory', err);
    });
  }

  /**
   * Ensure the cache directory exists
   */
  private async ensureCacheDir(): Promise<void> {
    try {
      await fs.mkdir(this.cacheDir, { recursive: true });
      this.logger.debug('Cache directory ensured', { cacheDir: this.cacheDir });
    } catch (error) {
      this.logger.error('Failed to create cache directory', error, { cacheDir: this.cacheDir });
    }
  }

  /**
   * Generate a cache key from parameters
   */
  generateKey(...args: any[]): string {
    const data = JSON.stringify(args);
    return createHash('sha256').update(data).digest('hex');
  }

  /**
   * Get value from cache (checks memory first, then disk)
   */
  async get<T>(key: string): Promise<T | null> {
    // Check memory cache first
    const memoryEntry = this.memoryCache.get(key);
    if (memoryEntry) {
      if (this.isValid(memoryEntry)) {
        this.updateAccessOrder(key);
        this.logger.debug('Memory cache hit', { key });
        return memoryEntry.value as T;
      } else {
        this.memoryCache.delete(key);
        this.logger.debug('Memory cache expired', { key });
      }
    }

    // Check persistent cache
    try {
      const diskEntry = await this.readFromDisk<T>(key);
      if (diskEntry && this.isValid(diskEntry)) {
        // Promote to memory cache
        this.setMemory(key, diskEntry.value, diskEntry.ttl);
        this.logger.debug('Disk cache hit', { key });
        return diskEntry.value;
      }
    } catch (error) {
      this.logger.debug('Disk cache miss', { key, error });
    }

    return null;
  }

  /**
   * Set value in cache (both memory and disk)
   */
  async set<T>(key: string, value: T, ttl?: number): Promise<void> {
    const actualTTL = ttl || this.defaultTTL;

    // Set in memory
    this.setMemory(key, value, actualTTL);

    // Set on disk
    try {
      await this.writeToDisk(key, value, actualTTL);
      this.logger.debug('Cache set', { key, ttl: actualTTL });
    } catch (error) {
      this.logger.warn('Failed to write to disk cache', { key, error });
    }
  }

  /**
   * Set value in memory cache with LRU eviction
   */
  private setMemory<T>(key: string, value: T, ttl: number): void {
    const entry: CacheEntry<T> = {
      value,
      timestamp: Date.now(),
      ttl,
      key,
    };

    this.memoryCache.set(key, entry);
    this.updateAccessOrder(key);

    // Evict LRU if needed
    if (this.memoryCache.size > this.maxMemoryItems) {
      const lruKey = this.accessOrder.shift();
      if (lruKey) {
        this.memoryCache.delete(lruKey);
        this.logger.debug('LRU eviction', { evicted: lruKey });
      }
    }
  }

  /**
   * Update access order for LRU
   */
  private updateAccessOrder(key: string): void {
    const index = this.accessOrder.indexOf(key);
    if (index > -1) {
      this.accessOrder.splice(index, 1);
    }
    this.accessOrder.push(key);
  }

  /**
   * Check if cache entry is still valid
   */
  private isValid(entry: CacheEntry<any>): boolean {
    return Date.now() - entry.timestamp < entry.ttl;
  }

  /**
   * Write cache entry to disk
   */
  private async writeToDisk<T>(key: string, value: T, ttl: number): Promise<void> {
    const entry: CacheEntry<T> = {
      value,
      timestamp: Date.now(),
      ttl,
      key,
    };

    const filePath = join(this.cacheDir, `${key}.json`);
    await fs.writeFile(filePath, JSON.stringify(entry), 'utf-8');
  }

  /**
   * Read cache entry from disk
   */
  private async readFromDisk<T>(key: string): Promise<CacheEntry<T> | null> {
    try {
      const filePath = join(this.cacheDir, `${key}.json`);
      const data = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(data) as CacheEntry<T>;
    } catch {
      return null;
    }
  }

  /**
   * Delete entry from cache
   */
  async delete(key: string): Promise<void> {
    this.memoryCache.delete(key);
    const index = this.accessOrder.indexOf(key);
    if (index > -1) {
      this.accessOrder.splice(index, 1);
    }

    try {
      const filePath = join(this.cacheDir, `${key}.json`);
      await fs.unlink(filePath);
      this.logger.debug('Cache entry deleted', { key });
    } catch {
      // File might not exist
    }
  }

  /**
   * Clear all cache entries
   */
  async clear(): Promise<void> {
    this.memoryCache.clear();
    this.accessOrder = [];

    try {
      const files = await fs.readdir(this.cacheDir);
      await Promise.all(
        files
          .filter(file => file.endsWith('.json'))
          .map(file => fs.unlink(join(this.cacheDir, file))),
      );
      this.logger.info('Cache cleared');
    } catch (error) {
      this.logger.warn('Failed to clear disk cache', { error });
    }
  }

  /**
   * Get cache statistics
   */
  getStats(): {
    memorySize: number;
    memoryKeys: string[];
    oldestEntry?: number;
    newestEntry?: number;
  } {
    const entries = Array.from(this.memoryCache.values());
    const timestamps = entries.map(e => e.timestamp);

    return {
      memorySize: this.memoryCache.size,
      memoryKeys: Array.from(this.memoryCache.keys()),
      oldestEntry: timestamps.length > 0 ? Math.min(...timestamps) : undefined,
      newestEntry: timestamps.length > 0 ? Math.max(...timestamps) : undefined,
    };
  }

  /**
   * Create a cached version of an async function
   */
  wrap<T extends (...args: any[]) => Promise<any>>(
    fn: T,
    options: {
      keyGenerator?: (...args: Parameters<T>) => string;
      ttl?: number;
      namespace?: string;
    } = {},
  ): T {
    const cache = this;
    const wrapped = async function(...args: Parameters<T>): Promise<ReturnType<T>> {
      // Generate cache key
      const keyParts = options.namespace ? [options.namespace] : [];
      if (options.keyGenerator) {
        keyParts.push(options.keyGenerator(...args));
      } else {
        keyParts.push(cache.generateKey(...args));
      }
      const key = keyParts.join(':');

      // Check cache
      const cached = await cache.get(key);
      if (cached !== null) {
        return cached as ReturnType<T>;
      }

      // Execute function
      const result = await fn(...args);

      // Cache result
      await cache.set(key, result, options.ttl);

      return result;
    };

    return wrapped as T;
  }
}

/**
 * Singleton instance for GitHub API cache
 */
export class GitHubAPICache {
  private static instance: MultiLevelCache;

  static getInstance(): MultiLevelCache {
    if (!this.instance) {
      this.instance = new MultiLevelCache({
        defaultTTL: 5 * 60 * 1000, // 5 minutes for API responses
        maxMemoryItems: 200,
        namespace: 'github-api',
      });
    }
    return this.instance;
  }
}

/**
 * Cache decorator for class methods
 */
export function Cached(options: {
  ttl?: number;
  keyGenerator?: (...args: any[]) => string;
  namespace?: string;
} = {}) {
  return function(target: any, propertyKey: string, descriptor: PropertyDescriptor) {
    const originalMethod = descriptor.value;
    const cache = GitHubAPICache.getInstance();

    descriptor.value = cache.wrap(originalMethod.bind(target), {
      ...options,
      namespace: options.namespace || `${target.constructor.name}.${propertyKey}`,
    });

    return descriptor;
  };
}
