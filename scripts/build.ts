// `bun run build`: the page the service serves (src/web/) into dist/web/, then the program, which holds those files.
// The page comes first and by itself: Bun does not put an HTML import into a program compiled with --bytecode.
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const web = join(root, 'dist', 'web');
mkdirSync(web, { recursive: true });

const page = await Bun.build({
  entrypoints: [join(root, 'src/web/main.tsx'), join(root, 'src/web/style.css')],
  outdir: web,
  target: 'browser',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  naming: 'page.[ext]',
  // Their addresses are the page's own, where the service answers with the files below.
  external: ['/sans.woff2', '/mono.woff2'],
});
for (const log of page.logs) console.error(String(log));
if (!page.success) process.exit(1);
copyFileSync(join(root, 'src/web/page.htm'), join(web, 'page.htm'));
for (const [name, from] of [['sans', 'geist/files/geist-latin-wght-normal'], ['mono', 'geist-mono/files/geist-mono-latin-wght-normal']] as const) {
  copyFileSync(join(root, 'node_modules/@fontsource-variable', `${from}.woff2`), join(web, `${name}.woff2`));
}

const program = Bun.spawnSync([process.execPath, 'build', join(root, 'src/cli/main.ts'), '--compile', '--bytecode', '--outfile', join(root, 'dist/vigivela')], { stdio: ['ignore', 'inherit', 'inherit'] });
process.exit(program.exitCode);
