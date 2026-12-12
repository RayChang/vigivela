import { expect, test } from 'bun:test';
import { slugify } from '../src/slug.ts';

test('lowercases and joins words with hyphens', () => {
  expect(slugify('Hello World')).toBe('hello-world');
});
test('drops punctuation', () => {
  expect(slugify("What's new, in 2026?")).toBe('whats-new-in-2026');
});
test('collapses spaces and hyphens', () => {
  expect(slugify('  a  --  b  ')).toBe('a-b');
});
test('keeps digits', () => {
  expect(slugify('Version 2.0 release')).toBe('version-20-release');
});
test('empty stays empty', () => {
  expect(slugify('   ')).toBe('');
});
