#!/usr/bin/env node
/**
 * Placeholder image gate: fails build if any placeholder image URLs remain.
 *
 * Scans dist/ for picsum.photos, loremflickr.com, and other common placeholder hosts.
 * These should be replaced with real product images before launch.
 *
 * Run after build:
 *   node scripts/verify-no-placeholders.mjs
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fg from 'fast-glob';

const PLACEHOLDER_HOSTS = [
  'picsum.photos',
  'loremflickr.com',
  'placeholder.com',
  'placehold.co',
  'via.placeholder.com',
  'dummyimage.com',
  'loremipsum.de',
];

const found = new Set();

const scanFile = (filePath) => {
  try {
    const content = readFileSync(filePath, 'utf8');
    for (const host of PLACEHOLDER_HOSTS) {
      // Use word boundary to avoid false positives from substrings like "images"
      const regex = new RegExp(`(https?://)?${host.replace(/\./g, '\\.')}(\\s|$|/|\\?)`, 'gi');
      const matches = content.match(regex);
      if (matches) {
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].match(regex)) {
            found.add(`${host} (line ${i + 1})`);
          }
        }
      }
    }
  } catch {
    // ignore read errors
  }
};

const scanDirectory = (dir) => {
  const files = fg.sync('**/*.{js,html,css,json}', { cwd: dir, absolute: true });
  for (const file of files) {
    // Skip files that are just build artifacts or vendor bundles
    // (they may contain placeholder URLs from database responses in comments)
    if (file.includes('node_modules') || file.includes('.worktrees')) continue;
    scanFile(file);
  }
};

// --- Validation -------------------------------------------------------------
const distPath = resolve('dist');
if (!existsSync(distPath)) {
  console.error('✗ dist/ directory not found. Run `npm run build` first.');
  process.exit(1);
}

scanDirectory(distPath);

if (found.size > 0) {
  console.error('✗ Placeholder image URLs found in build output:');
  for (const url of found) {
    console.error(`  - ${url}`);
  }
  console.error('\nReplace these with real product images hosted in Supabase Storage or your CDN.');
  console.error('See supabase/seed.sql for current placeholder URLs that need replacement.');
  process.exit(1);
}

console.log('✓ No placeholder image URLs found in build output');
