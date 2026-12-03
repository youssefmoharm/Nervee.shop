/**
 * Edge Functions receive requests whose headers are immutable: in Deno.serve
 * (and std/http serve) `req.headers.set()` throws "Cannot change headers:
 * headers are immutable". create-order called it after the order was placed,
 * so every successful checkout answered 500 and told the shopper the order
 * had failed. Put per-request values on the Response headers instead.
 *
 * Run: npm run test:deno
 */

const FUNCTIONS_DIR = new URL('../../supabase/functions/', import.meta.url);
const MUTATION = /\b(req|request)\.headers\.(set|append|delete)\s*\(/;

async function* sourceFiles(dir: URL): AsyncGenerator<URL> {
  for await (const entry of Deno.readDir(dir)) {
    const url = new URL(entry.name + (entry.isDirectory ? '/' : ''), dir);
    if (entry.isDirectory) yield* sourceFiles(url);
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) yield url;
  }
}

Deno.test('no edge function mutates the incoming request headers', async () => {
  const offenders: string[] = [];
  let scanned = 0;
  for await (const file of sourceFiles(FUNCTIONS_DIR)) {
    scanned++;
    const lines = (await Deno.readTextFile(file)).split('\n');
    lines.forEach((line, i) => {
      if (MUTATION.test(line) && !line.trim().startsWith('//')) {
        offenders.push(`${file.pathname.split('/supabase/functions/')[1]}:${i + 1}`);
      }
    });
  }
  if (scanned < 10) throw new Error(`expected to scan the edge functions, scanned ${scanned}`);
  if (offenders.length > 0) {
    throw new Error(`request headers are immutable at runtime; mutated at ${offenders.join(', ')}`);
  }
});
