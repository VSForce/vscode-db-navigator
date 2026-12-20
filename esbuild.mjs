import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const watch = process.argv.includes('--watch');

function copySqlWasm() {
  const src = path.resolve('node_modules/sql.js/dist/sql-wasm.wasm');
  const destDir = path.resolve('dist');
  const dest = path.join(destDir, 'sql-wasm.wasm');
  if (fs.existsSync(src)) {
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

const copyWasmPlugin = {
  name: 'copy-sql-wasm',
  setup(build) {
    build.onEnd(() => {
      copySqlWasm();
    });
  }
};

const ctx = await esbuild.context({
  entryPoints: ['src/extension.ts'],
  bundle: true,
  format: 'cjs',
  minify: !watch,
  sourcemap: watch,
  platform: 'node',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  plugins: [copyWasmPlugin],
  logLevel: 'info'
});

if (watch) {
  await ctx.watch();
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
