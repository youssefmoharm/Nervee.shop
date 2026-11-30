#!/usr/bin/env node
/**
 * Uptime endpoint test script.
 * 
 * Tests the production site endpoints to diagnose uptime check failures.
 * Logs detailed information for debugging.
 */

import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

const ENDPOINTS = [
  'https://www.nerveey.shop/',
  'https://www.nerveey.shop/sitemap.xml',
];

const TIMEOUT_MS = 30000;

const testEndpoint = async (url) => {
  const startTime = Date.now();
  
  try {
    const parsedUrl = new URL(url);
    const isHttps = parsedUrl.protocol === 'https:';
    const client = isHttps ? https : http;
    
    return new Promise((resolve) => {
      const req = client.request(url, {
        timeout: TIMEOUT_MS,
        headers: {
          'User-Agent': 'NERVE-Uptime-Monitor/1.0',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      }, (res) => {
        let body = '';
        
        res.on('data', (chunk) => {
          body += chunk;
        });
        
        res.on('end', () => {
          const duration = Date.now() - startTime;
          resolve({
            url,
            statusCode: res.statusCode,
            statusMessage: res.statusMessage,
            headers: res.headers,
            bodySize: body.length,
            duration,
            success: res.statusCode >= 200 && res.statusCode < 300,
          });
        });
      });
      
      req.on('timeout', () => {
        req.destroy();
        resolve({
          url,
          statusCode: null,
          statusMessage: 'TIMEOUT',
          success: false,
          error: 'Request timed out after 30 seconds',
        });
      });
      
      req.on('error', (error) => {
        resolve({
          url,
          statusCode: null,
          statusMessage: 'ERROR',
          success: false,
          error: error.message,
        });
      });
      
      req.end();
    });
  } catch (error) {
    return {
      url,
      statusCode: null,
      statusMessage: 'EXCEPTION',
      success: false,
      error: error.message,
    };
  }
};

const runTests = async () => {
  console.log('=== NERVE Uptime Test ===\n');
  console.log(`Timestamp: ${new Date().toISOString()}\n`);
  
  const results = [];
  
  for (const endpoint of ENDPOINTS) {
    console.log(`Testing: ${endpoint}`);
    const result = await testEndpoint(endpoint);
    results.push(result);
    
    console.log(`  Status: ${result.statusCode ?? result.statusMessage}`);
    console.log(`  Success: ${result.success}`);
    console.log(`  Duration: ${result.duration}ms`);
    
    if (!result.success) {
      console.log(`  Error: ${result.error || result.statusMessage}`);
    }
    
    console.log('');
  }
  
  // Summary
  const successCount = results.filter(r => r.success).length;
  console.log('=== Summary ===');
  console.log(`Total: ${ENDPOINTS.length}`);
  console.log(`Success: ${successCount}`);
  console.log(`Failed: ${ENDPOINTS.length - successCount}`);
  
  if (successCount < ENDPOINTS.length) {
    console.log('\n⚠️  Some endpoints are failing. Check logs above for details.');
    process.exit(1);
  } else {
    console.log('\n✅ All endpoints responding successfully.');
    process.exit(0);
  }
};

runTests();
