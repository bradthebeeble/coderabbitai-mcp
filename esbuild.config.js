import { build } from 'esbuild';
import { readFileSync } from 'fs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf8'));

const isDev = process.argv.includes('--dev');
const isWatch = process.argv.includes('--watch');

const buildOptions = {
  entryPoints: ['src/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'node18',
  outfile: 'dist/index.js',
  format: 'esm',

  // Keep the shebang
  banner: {
    js: '#!/usr/bin/env node',
  },

  // External dependencies that shouldn't be bundled
  external: [
    // Keep MCP SDK external as it's a peer dependency
    '@modelcontextprotocol/sdk',
    '@modelcontextprotocol/sdk/*',
  ],

  // Development vs Production settings
  minify: !isDev,
  sourcemap: isDev ? 'inline' : false,
  keepNames: true,

  // Bundle all dependencies except externals
  packages: 'bundle',

  // Tree shaking
  treeShaking: true,

  // Define environment variables
  define: {
    'process.env.NODE_ENV': isDev ? '"development"' : '"production"',
  },

  // Log level
  logLevel: 'info',

  // Metadata for analysis
  metafile: !isDev,

  // Handle TypeScript paths
  tsconfig: './tsconfig.json',
};

async function runBuild() {
  try {
    if (isWatch) {
      console.log('🔄 Watching for changes...');
      const ctx = await build({
        ...buildOptions,
        sourcemap: 'inline',
        minify: false,
      });
      await ctx.watch();
    } else {
      console.log(`📦 Building ${isDev ? 'development' : 'production'} bundle...`);
      const result = await build(buildOptions);

      if (result.metafile) {
        // Write metafile for bundle analysis
        const { writeFileSync } = await import('fs');
        writeFileSync('dist/meta.json', JSON.stringify(result.metafile));
        console.log('📊 Bundle metadata written to dist/meta.json');

        // Calculate bundle size
        const outSize = result.metafile.outputs['dist/index.js'].bytes;
        console.log(`✨ Bundle size: ${(outSize / 1024).toFixed(2)} KB`);
      }

      console.log('✅ Build completed successfully!');
    }
  } catch (error) {
    console.error('❌ Build failed:', error);
    process.exit(1);
  }
}

runBuild();
