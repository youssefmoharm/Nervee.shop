// Test the actual CSS background-image property being generated
const SUPABASE_URL = 'https://gfmxvvjqlhrnmidutjwx.supabase.co';
const STORAGE_BUCKET = 'product-images';

const sliderImg = (filename) => {
  const encodedFilename = encodeURIComponent(filename);
  const url = `${SUPABASE_URL}/storage/v1/object/public/${STORAGE_BUCKET}/slider/${encodedFilename}`;
  console.log(`Generated URL for "${filename}": ${url}`);
  console.log(`CSS background-image: url(${url})`);
  console.log('');
  return url;
};

console.log('Testing CSS background-image generation:\n');
console.log('=========================================\n');

const slides = [
  { id: 'slide-1', image: sliderImg('slide 1.jpeg') },
  { id: 'slide-2', image: sliderImg('slide 2.jpeg') },
  { id: 'slide-3', image: sliderImg('slide 3.jpeg') },
  { id: 'slide-4', image: sliderImg('slide 4.jpeg') },
];

console.log('\nTesting actual fetch to verify URLs work:\n');
console.log('==========================================\n');

async function testUrl(url) {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    console.log(`${url}`);
    console.log(`Status: ${response.status} ${response.statusText}`);
    console.log('Content-Type:', response.headers.get('Content-Type'));
    console.log('');
    return response.status === 200;
  } catch (error) {
    console.log(`${url}`);
    console.log(`Error: ${error.message}`);
    console.log('');
    return false;
  }
}

// Test each URL
Promise.all(slides.map(slide => testUrl(slide.image)))
  .then(results => {
    const allGood = results.every(r => r);
    console.log(`\n${allGood ? '✓ All URLs are accessible!' : '✗ Some URLs failed'}`);
  })
  .catch(console.error);