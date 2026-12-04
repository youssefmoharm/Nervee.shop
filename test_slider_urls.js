// Test the slider image URLs
const SUPABASE_URL = 'https://gfmxvvjqlhrnmidutjwx.supabase.co';
const BUCKET = 'product-images';

const sliderImages = [
  'DSC09996.jpg.jpeg',
  'IMG_6450.jpg.jpeg',
  'IMG_6508.jpg.jpeg',
  'IMG_6509.jpg.jpeg',
];

console.log('Testing slider image URLs...\n');

sliderImages.forEach((filename, index) => {
  const url = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/slider/${filename}`;
  console.log(`Slide ${index + 1}: ${filename}`);
  console.log(`URL: ${url}`);
  console.log(`→ Open in browser to test: ${url}\n`);
});

console.log('INSTRUCTIONS:');
console.log('1. Copy each URL above and paste in your browser');
console.log('2. If you see the image, the slider will work!');
console.log('3. If you get "not found" or error:');
console.log('   a. Check the filenames are exactly as shown above');
console.log('   b. Check the images are in the "slider" folder in the "product-images" bucket');
console.log('   c. Make sure images are uploaded to Supabase Storage');
