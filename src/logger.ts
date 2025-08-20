export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogContext {
  service?: string;
  module?: string;
  requestId?: string;
  [key: string]: unknown;
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: LogContext;
  error?: {
    message: string;
    stack?: string;
    code?: string;
  };
  [key: string]: unknown;
}

export class Logger {
  private static instance: Logger;
  private context: LogContext;
  private logLevel: LogLevel;
  private isStdioTransport: boolean;

  constructor(context: LogContext = {}) {
    this.context = context;
    this.isStdioTransport = process.env.MCP_TRANSPORT === 'stdio' || !process.env.MCP_TRANSPORT;

    // Set log level from environment or default to 'info'
    const envLevel = process.env.CODERABBIT_LOG_LEVEL?.toLowerCase() as LogLevel;
    this.logLevel = envLevel && ['debug', 'info', 'warn', 'error'].includes(envLevel)
      ? envLevel
      : 'info';
  }

  static getInstance(context?: LogContext): Logger {
    if (!Logger.instance) {
      Logger.instance = new Logger(context);
    }
    return Logger.instance;
  }

  private shouldLog(level: LogLevel): boolean {
    const levels: LogLevel[] = ['debug', 'info', 'warn', 'error'];
    const currentLevelIndex = levels.indexOf(this.logLevel);
    const messageLevelIndex = levels.indexOf(level);
    return messageLevelIndex >= currentLevelIndex;
  }

  private formatError(error: unknown): { message: string; stack?: string; code?: string; } {
    if (error instanceof Error) {
      return {
        message: error.message,
        stack: error.stack,
        code: (error as any).code,
      };
    }
    return { message: String(error) };
  }

  private log(level: LogLevel, message: string, extra: Record<string, unknown> = {}): void {
    if (!this.shouldLog(level)) {
      return;
    }

    const logEntry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      context: Object.keys(this.context).length > 0 ? this.context : undefined,
      ...extra,
    };

    // For STDIO transport, write to stderr to avoid interfering with protocol
    // For other transports, use console.log
    const output = JSON.stringify(logEntry);

    if (this.isStdioTransport) {
      // STDIO transport: use stderr exclusively
      console.error(output);
    } else {
      // HTTP/SSE transport: can use stdout
      console.log(output);
    }
  }

  debug(message: string, extra?: Record<string, unknown>): void {
    this.log('debug', message, extra);
  }

  info(message: string, extra?: Record<string, unknown>): void {
    this.log('info', message, extra);
  }

  warn(message: string, extra?: Record<string, unknown>): void {
    this.log('warn', message, extra);
  }

  error(message: string, error?: unknown, extra?: Record<string, unknown>): void {
    const errorDetails = error ? { error: this.formatError(error) } : {};
    this.log('error', message, { ...errorDetails, ...extra });
  }

  // Create a child logger with additional context
  child(additionalContext: LogContext): Logger {
    return new Logger({ ...this.context, ...additionalContext });
  }

  // Update the context for this logger instance
  setContext(context: LogContext): void {
    this.context = { ...this.context, ...context };
  }

  // Clear specific context keys
  clearContext(...keys: string[]): void {
    for (const key of keys) {
      delete this.context[key];
    }
  }

  // Create a logger for a specific module
  static forModule(moduleName: string): Logger {
    return new Logger({ module: moduleName });
  }

  // Log method execution with timing
  async logTiming<T>(
    operation: string,
    fn: () => Promise<T>,
    extra?: Record<string, unknown>,
  ): Promise<T> {
    const startTime = Date.now();
    this.debug(`Starting ${operation}`, extra);

    try {
      const result = await fn();
      const duration = Date.now() - startTime;
      this.info(`Completed ${operation}`, { duration_ms: duration, ...extra });
      return result;
    } catch (error) {
      const duration = Date.now() - startTime;
      this.error(`Failed ${operation}`, error, { duration_ms: duration, ...extra });
      throw error;
    }
  }
}
