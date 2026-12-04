#!/usr/bin/env node
/**
 * Verify that sitemap.xml exists in dist/ and contains valid URLs.
 * Run at build time: node scripts/verify-sitemap.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SITEMAP_PATH = resolve(process.cwd(), 'dist', 'sitemap.xml');
const MIN_URLS = 5; // Minimum number of URLs expected

console.log('🔍 Verifying sitemap...');

if (!existsSync(SITEMAP_PATH)) {
  console.error(`❌ FAIL: sitemap.xml not found at ${SITEMAP_PATH}`);
  process.exit(1);
}

try {
  const content = readFileSync(SITEMAP_PATH, 'utf-8');
  
  if (!content || content.trim().length === 0) {
    console.error('❌ FAIL: sitemap.xml is empty');
    process.exit(1);
  }

  // Check for XML declaration
  if (!content.includes('<?xml')) {
    console.error('❌ FAIL: sitemap.xml missing XML declaration');
    process.exit(1);
  }

  // Check for urlset
  if (!content.includes('<urlset')) {
    console.error('❌ FAIL: sitemap.xml missing <urlset> element');
    process.exit(1);
  }

  // Count URLs
  const urlMatches = content.match(/<url>/g) || [];
  const urlCount = urlMatches.length;

  if (urlCount < MIN_URLS) {
    console.error(`❌ FAIL: sitemap.xml has only ${urlCount} URLs (expected at least ${MIN_URLS})`);
    process.exit(1);
  }

  // Validate URLs are present and have loc elements
  const locMatches = content.match(/<loc>([^<]+)<\/loc>/g) || [];
  
  if (locMatches.length === 0) {
    console.error('❌ FAIL: sitemap.xml has no <loc> elements');
    process.exit(1);
  }

  // Extract and validate URL scheme
  const urls = locMatches.map(match => match.replace(/<\/?loc>/g, ''));
  const invalidUrls = urls.filter(url => {
    try {
      new URL(url);
      return false;
    } catch {
      return true;
    }
  });

  if (invalidUrls.length > 0) {
    console.error(`❌ FAIL: sitemap.xml contains invalid URLs:`);
    invalidUrls.forEach(url => console.error(`  - ${url}`));
    process.exit(1);
  }

  // Check for required pages
  const requiredPaths = ['/shop', '/about', '/contact'];
  const urlsString = urls.join('|');
  const missingPaths = requiredPaths.filter(path => !urlsString.includes(path));

  if (missingPaths.length > 0) {
    console.warn(`⚠️  WARNING: sitemap.xml missing expected paths: ${missingPaths.join(', ')}`);
  }

  console.log(`✅ PASS: sitemap.xml verified`);
  console.log(`  - ${urlCount} URLs found`);
  console.log(`  - All URLs are valid`);
  console.log(`  - File size: ${(content.length / 1024).toFixed(2)} KB`);

} catch (err) {
  console.error(`❌ FAIL: Error reading sitemap.xml:`, err instanceof Error ? err.message : String(err));
  process.exit(1);
}
