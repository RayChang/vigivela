// `bun run build`: the page the service serves (src/web/) into dist/web/, then the program, which holds those files.
// The page comes first and by itself: Bun does not put an HTML import into a program compiled with --bytecode.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { compile } from 'tailwindcss';

const root = join(import.meta.dir, '..');
const web = join(root, 'dist', 'web');
mkdirSync(web, { recursive: true });

// The classes the glass controls are written with. Tailwind makes a rule for each name it knows and passes over the rest,
// so every word of their files is offered to it: that needs neither its own reader nor its command, which are native code.
const GLASS = ['src/web/vendor/liquid-glass', 'src/web'].flatMap((dir) => readdirSync(join(root, dir)).filter((file) => /glass.*\.tsx?$/.test(file)).map((file) => join(root, dir, file)));
const names = new Set(GLASS.flatMap((file) => readFileSync(file, 'utf8').split(/[\s"'`]+/)));
// The names of the layers come first, here and not in style.css: Bun puts an imported file before the statements around it.
const { build } = await compile("@layer theme, base, utilities; @import 'tailwindcss/theme.css' layer(theme); @import 'tailwindcss/utilities.css' layer(utilities); @custom-variant dark (&:where(.dark, .dark *));", {
  base: root,
  loadStylesheet: async (id, base) => {
    const path = createRequire(join(root, 'package.json')).resolve(id);
    return { path, base: dirname(path) || base, content: readFileSync(path, 'utf8') };
  },
});
writeFileSync(join(web, 'glass.css'), build([...names]));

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

// What drives the browser of the evaluator (src/engine/browser.ts), as one file. A program compiled by Bun can run it.
const browser = join(root, 'dist/browser');
mkdirSync(browser, { recursive: true });
const pack = Bun.spawnSync(['tar', '-czf', join(browser, 'chrome-devtools-mcp.tgz'), '-C', join(root, 'node_modules/chrome-devtools-mcp'), 'package.json', 'LICENSE', 'out'], { stdio: ['ignore', 'inherit', 'inherit'] });
if (pack.exitCode !== 0) process.exit(1);

const program = Bun.spawnSync([process.execPath, 'build', join(root, 'src/cli/main.ts'), '--compile', '--bytecode', '--outfile', join(root, 'dist/vigivela')], { stdio: ['ignore', 'inherit', 'inherit'] });
process.exit(program.exitCode);
