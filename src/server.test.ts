import { describe, it, expect, beforeEach, vi } from 'vitest';
import { CodeRabbitMCPServer } from './server.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';

// Mock environment
vi.stubEnv('GITHUB_PAT', 'test-token');

// Mock the SDK Server
vi.mock('@modelcontextprotocol/sdk/server/index.js', () => {
  class MockServer {
    setRequestHandler = vi.fn();
    connect = vi.fn();
    onError = vi.fn();
  }
  return { Server: MockServer };
});

// Mock StdioServerTransport
vi.mock('@modelcontextprotocol/sdk/server/stdio.js', () => {
  class MockStdioServerTransport {
    constructor() {}
  }
  return { StdioServerTransport: MockStdioServerTransport };
});

describe('CodeRabbitMCPServer', () => {
  let server: CodeRabbitMCPServer;

  beforeEach(() => {
    vi.clearAllMocks();
    server = new CodeRabbitMCPServer();
  });

  describe('constructor', () => {
    it('should initialize with server and GitHub client', () => {
      expect(server['server']).toBeDefined();
      expect(server['githubClient']).toBeDefined();
    });
  });

  describe('run', () => {
    it('should connect transport', async () => {
      const connectSpy = vi.spyOn(server['server'], 'connect');

      await server.run();

      expect(connectSpy).toHaveBeenCalled();
    });
  });
});
