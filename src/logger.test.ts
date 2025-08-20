import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { Logger } from './logger';

describe('Logger', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let consoleLogSpy: ReturnType<typeof vi.spyOn>;
  const originalEnv = process.env;

  // Helper to parse log output
  const parseLogOutput = (spy: ReturnType<typeof vi.spyOn>, callIndex: number = 0) => {
    return JSON.parse(spy.mock.calls[callIndex][0] as string);
  };

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = originalEnv;
  });

  describe('Log Level Configuration', () => {
    it('should default to info level when no environment variable is set', () => {
      delete process.env.CODERABBIT_LOG_LEVEL;
      const logger = new Logger();

      logger.debug('debug message');
      logger.info('info message');

      // Debug should not be logged, info should be
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      const logOutput = JSON.parse(consoleErrorSpy.mock.calls[0][0] as string);
      expect(logOutput.message).toBe('info message');
    });

    it('should respect log level from environment variable', () => {
      process.env.CODERABBIT_LOG_LEVEL = 'debug';
      const logger = new Logger();

      logger.debug('debug message');
      logger.info('info message');

      // Both should be logged
      expect(consoleErrorSpy).toHaveBeenCalledTimes(2);
    });

    it('should handle invalid log level gracefully', () => {
      process.env.CODERABBIT_LOG_LEVEL = 'invalid';
      const logger = new Logger();

      logger.info('info message');

      // Should default to info level
      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('STDIO Transport', () => {
    it('should write to stderr when MCP_TRANSPORT is stdio', () => {
      process.env.MCP_TRANSPORT = 'stdio';
      const logger = new Logger();

      logger.info('test message');

      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
      expect(consoleLogSpy).toHaveBeenCalledTimes(0);

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.message).toBe('test message');
      expect(logOutput.level).toBe('info');
    });

    it('should write to stdout when MCP_TRANSPORT is not stdio', () => {
      process.env.MCP_TRANSPORT = 'http';
      const logger = new Logger();

      logger.info('test message');

      expect(consoleLogSpy).toHaveBeenCalledTimes(1);
      expect(consoleErrorSpy).toHaveBeenCalledTimes(0);
    });
  });

  describe('Log Methods', () => {
    beforeEach(() => {
      process.env.CODERABBIT_LOG_LEVEL = 'debug';
    });

    it('should log debug messages', () => {
      const logger = new Logger();
      logger.debug('debug message', { extra: 'data' });

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.level).toBe('debug');
      expect(logOutput.message).toBe('debug message');
      expect(logOutput.extra).toBe('data');
    });

    it('should log info messages', () => {
      const logger = new Logger();
      logger.info('info message');

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.level).toBe('info');
      expect(logOutput.message).toBe('info message');
    });

    it('should log warn messages', () => {
      const logger = new Logger();
      logger.warn('warning message');

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.level).toBe('warn');
      expect(logOutput.message).toBe('warning message');
    });

    it('should log error messages with error details', () => {
      const logger = new Logger();
      const error = new Error('test error');
      logger.error('error message', error);

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.level).toBe('error');
      expect(logOutput.message).toBe('error message');
      expect(logOutput.error.message).toBe('test error');
      expect(logOutput.error.stack).toBeDefined();
    });

    it('should handle non-Error objects in error logging', () => {
      const logger = new Logger();
      logger.error('error message', 'string error');

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.error.message).toBe('string error');
    });
  });

  describe('Context Management', () => {
    it('should include context in log entries', () => {
      const logger = new Logger({ service: 'test-service', requestId: '123' });
      logger.info('test message');

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.context).toEqual({
        service: 'test-service',
        requestId: '123',
      });
    });

    it('should create child logger with additional context', () => {
      const logger = new Logger({ service: 'test' });
      const childLogger = logger.child({ module: 'child' });

      childLogger.info('child message');

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.context).toEqual({
        service: 'test',
        module: 'child',
      });
    });

    it('should set and clear context dynamically', () => {
      const logger = new Logger();

      logger.setContext({ requestId: '456' });
      logger.info('with context');

      let logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.context?.requestId).toBe('456');

      logger.clearContext('requestId');
      logger.info('without context');

      logOutput = parseLogOutput(consoleErrorSpy, 1);
      expect(logOutput.context?.requestId).toBeUndefined();
    });
  });

  describe('Static Methods', () => {
    it('should create logger for module', () => {
      const logger = Logger.forModule('TestModule');
      logger.info('module message');

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.context?.module).toBe('TestModule');
    });

    it('should return singleton instance', () => {
      const logger1 = Logger.getInstance();
      const logger2 = Logger.getInstance();

      expect(logger1).toBe(logger2);
    });
  });

  describe('Timing Operations', () => {
    it('should log successful operation timing', async () => {
      process.env.CODERABBIT_LOG_LEVEL = 'debug';
      const logger = new Logger();

      const result = await logger.logTiming('test operation', async () => {
        await new Promise(resolve => setTimeout(resolve, 10));
        return 'success';
      });

      expect(result).toBe('success');
      expect(consoleErrorSpy).toHaveBeenCalledTimes(2);

      const startLog = parseLogOutput(consoleErrorSpy);
      expect(startLog.message).toBe('Starting test operation');

      const endLog = parseLogOutput(consoleErrorSpy, 1);
      expect(endLog.message).toBe('Completed test operation');
      expect(endLog.duration_ms).toBeGreaterThanOrEqual(10);
    });

    it('should log failed operation timing', async () => {
      process.env.CODERABBIT_LOG_LEVEL = 'debug';
      const logger = new Logger();
      const error = new Error('operation failed');

      await expect(logger.logTiming('test operation', async () => {
        throw error;
      })).rejects.toThrow('operation failed');

      expect(consoleErrorSpy).toHaveBeenCalledTimes(2);

      const errorLog = parseLogOutput(consoleErrorSpy, 1);
      expect(errorLog.message).toBe('Failed test operation');
      expect(errorLog.error.message).toBe('operation failed');
    });
  });

  describe('Log Entry Format', () => {
    it('should include timestamp in ISO format', () => {
      const logger = new Logger();
      logger.info('test');

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    it('should include all expected fields', () => {
      const logger = new Logger({ service: 'test' });
      logger.info('message', { extra: 'field' });

      const logOutput = parseLogOutput(consoleErrorSpy);
      expect(logOutput).toHaveProperty('timestamp');
      expect(logOutput).toHaveProperty('level');
      expect(logOutput).toHaveProperty('message');
      expect(logOutput).toHaveProperty('context');
      expect(logOutput).toHaveProperty('extra');
    });
  });
});
