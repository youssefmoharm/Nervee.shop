// Test script to check if image URLs are accessible
const SUPABASE_URL = 'https://gfmxvvjqlhrnmidutjwx.supabase.co';
const buckets = ['product-images', 'products', 'images', 'public'];

const imagePaths = [
  '/products/honey-wide-leg-denim/dark-wash/01-front.jpg',
  '/products/honey-wide-leg-denim/dark-wash/02-back.jpg',
  '/products/heavy-ribbed-cardigan/ivory-cream/01-front.jpg',
  '/products/heavy-ribbed-cardigan/ivory-cream/02-side.jpg',
];

console.log('Testing image URLs...\n');

for (const bucket of buckets) {
  console.log(`\n=== Testing bucket: ${bucket} ===`);

  for (const path of imagePaths) {
    const url = `${SUPABASE_URL}/storage/v1/object/public/${bucket}${path}`;
    console.log(`Testing: ${url}`);

    // Note: In a real script we'd use fetch, but this gives you the URLs to test manually
    console.log(`  → Open in browser: ${url}`);
  }
}

console.log('\n=== INSTRUCTIONS ===');
console.log('1. Copy one of the URLs above and paste it in your browser');
console.log('2. If you see the image, that bucket is correct!');
console.log('3. If you get an error or "not found", try the next bucket');
console.log(
  '4. Tell me which bucket worked, or if none worked, what folder structure you used in Supabase Storage',
);
