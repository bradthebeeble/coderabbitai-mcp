# Contributing to CodeRabbit MCP Server

Thank you for your interest in contributing to the CodeRabbit MCP Server! This document provides guidelines and
instructions for contributing to the project.

## Table of Contents

- [Development Setup](#development-setup)
- [Architecture Overview](#architecture-overview)
- [Code Style](#code-style)
- [Testing](#testing)
- [Submitting Changes](#submitting-changes)
- [Debugging](#debugging)

## Development Setup

### Prerequisites

- Node.js 18+
- pnpm package manager
- GitHub Personal Access Token with repo permissions

### Installation

```bash
# Clone the repository
git clone https://github.com/bradthebeeble/coderabbitai-mcp.git
cd coderabbitai-mcp

# Install dependencies
pnpm install

# Set up environment
export GITHUB_PAT=your_github_token

# Build the project
pnpm run build
```

### Development Commands

```bash
# Development build with watch mode
pnpm run dev

# Run tests
pnpm test

# Run tests with coverage
pnpm test:coverage

# Lint code
pnpm run lint

# Build for production
pnpm run build:esbuild

# Run MCP Inspector
npx @modelcontextprotocol/inspector dist/index.js
```

## Architecture Overview

### Project Structure

```
src/
├── index.ts           # Entry point
├── server.ts          # MCP server implementation
├── github-client.ts   # GitHub API client with caching
├── logger.ts          # Structured logging system
├── errors.ts          # Error handling classes
├── rate-limiter.ts    # Rate limiting implementation
├── cache.ts           # Multi-level caching
├── types.ts           # TypeScript type definitions
└── tools/             # Tool implementations
    ├── get-reviews.ts
    ├── get-review-details.ts
    ├── get-comments.ts
    ├── get-comment-details.ts
    ├── resolve-comment.ts
    └── resolve-conversation.ts
```

### Key Components

#### 1. **MCP Server** (`server.ts`)

- Handles tool registration and execution
- Manages prompts for CodeRabbit analysis
- Provides error handling and logging

#### 2. **GitHub Client** (`github-client.ts`)

- REST and GraphQL API integration
- Built-in rate limiting (5000 req/hour)
- Multi-level caching for performance
- Comprehensive error handling

#### 3. **Rate Limiter** (`rate-limiter.ts`)

- Token bucket algorithm
- Exponential backoff for retries
- GitHub-specific rate limit handling

#### 4. **Cache System** (`cache.ts`)

- Two-level cache (memory + disk)
- LRU eviction for memory cache
- Configurable TTL per operation
- Cache decorators for methods

#### 5. **Logger** (`logger.ts`)

- Structured JSON logging
- Context management
- stderr output for STDIO transport
- Multiple log levels

#### 6. **Error Handling** (`errors.ts`)

- Custom error class hierarchy
- MCP error code mapping
- User-friendly error messages
- Retry logic for transient errors

## Code Style

### TypeScript Guidelines

- Use strict TypeScript configuration
- Prefer interfaces over type aliases for object shapes
- Use Zod for runtime validation
- Document all public APIs with JSDoc

### Linting

We use oxlint for fast linting:

```bash
pnpm run lint        # Check for issues
pnpm run lint:fix    # Auto-fix issues
```

### Best Practices

1. **Always use pnpm** for package management
2. **Test after each change** - ensure tests pass
3. **Use structured logging** - never use console.log directly
4. **Handle errors properly** - use custom error classes
5. **Cache API responses** - reduce GitHub API calls
6. **Validate inputs** - use Zod schemas

## Testing

### Running Tests

```bash
# Run all tests
pnpm test

# Run with coverage
pnpm test:coverage

# Run specific test file
pnpm test src/logger.test.ts

# Run in watch mode
pnpm test:watch
```

### Writing Tests

- Use Vitest for testing
- Mock external dependencies with MSW
- Aim for 85%+ code coverage
- Test error paths and edge cases

Example test structure:

```typescript
import { describe, it, expect, beforeEach } from 'vitest';

describe('Component', () => {
  beforeEach(() => {
    // Setup
  });

  it('should handle normal case', () => {
    // Test implementation
  });

  it('should handle error case', () => {
    // Test error handling
  });
});
```

### Mocking

Use MSW for API mocking:

```typescript
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

const server = setupServer(
  http.get('https://api.github.com/...', () => {
    return HttpResponse.json({ data: 'mocked' });
  }),
);
```

## Submitting Changes

### Pull Request Process

1. **Fork the repository**
2. **Create a feature branch**
   ```bash
   git checkout -b feature/your-feature-name
   ```

3. **Make your changes**
   - Write tests for new functionality
   - Update documentation if needed
   - Ensure all tests pass
   - Run linting

4. **Commit your changes**
   ```bash
   git add .
   git commit -m "feat: add new feature"
   ```

5. **Push to your fork**
   ```bash
   git push origin feature/your-feature-name
   ```

6. **Create a Pull Request**
   - Use a descriptive title
   - Reference any related issues
   - Describe what changes you made and why

### Commit Message Convention

Follow conventional commits:

- `feat:` New feature
- `fix:` Bug fix
- `docs:` Documentation changes
- `test:` Test additions or fixes
- `refactor:` Code refactoring
- `perf:` Performance improvements
- `chore:` Maintenance tasks

## Debugging

### Using MCP Inspector

```bash
# Build the project
pnpm run build

# Run with inspector
npx @modelcontextprotocol/inspector dist/index.js
```

### Debug Logging

Set environment variable for verbose logging:

```bash
export MCP_DEBUG=true
export LOG_LEVEL=debug
```

### Common Issues

#### Rate Limiting

- Check `x-ratelimit-remaining` headers
- Wait for reset time
- Use caching to reduce API calls

#### Authentication Errors

- Verify GITHUB_PAT is set correctly
- Check token permissions (needs repo access)
- Ensure token hasn't expired

#### Cache Issues

- Clear cache: `rm -rf /tmp/coderabbit-mcp/cache`
- Check disk space for persistent cache
- Verify file permissions

### Performance Profiling

```bash
# Run with Node.js profiling
node --inspect dist/index.js

# Use Chrome DevTools for profiling
# Navigate to chrome://inspect
```

## Getting Help

- **Issues**: [GitHub Issues](https://github.com/bradthebeeble/coderabbitai-mcp/issues)
- **Discussions**: Use GitHub Discussions for questions
- **Documentation**: Check the README and this guide

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
