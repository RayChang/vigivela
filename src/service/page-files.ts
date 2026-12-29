// The page the service serves, embedded in the program. `bun run build` makes these files from src/web/ first.
import css from '../../dist/web/page.css' with { type: 'file' };
import html from '../../dist/web/page.htm' with { type: 'file' };
import js from '../../dist/web/page.js' with { type: 'file' };
import mono from '../../dist/web/mono.woff2' with { type: 'file' };
import sans from '../../dist/web/sans.woff2' with { type: 'file' };
import type { PageFile } from './dashboard.ts';

export const PAGE_FILES: Record<string, PageFile> = {
  '/': { path: html, type: 'text/html; charset=utf-8' },
  '/page.js': { path: js, type: 'text/javascript; charset=utf-8' },
  '/page.css': { path: css, type: 'text/css; charset=utf-8' },
  '/sans.woff2': { path: sans, type: 'font/woff2' },
  '/mono.woff2': { path: mono, type: 'font/woff2' },
};
