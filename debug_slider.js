// Debug slider image URLs
const SUPABASE_URL = 'https://gfmxvvjqlhrnmidutjwx.supabase.co';
const BUCKET = 'product-images';

const sliderImages = [
  'DSC09996.jpg.jpeg',
  'IMG_6450.jpg.jpeg', 
  'IMG_6508.jpg.jpeg',
  'IMG_6509.jpg.jpeg'
];

async function testImages() {
  console.log('Testing slider image accessibility...\n');
  
  for (const filename of sliderImages) {
    const url = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/slider/${filename}`;
    console.log(`Testing: ${filename}`);
    console.log(`URL: ${url}`);
    
    try {
      const response = await fetch(url, { method: 'HEAD' });
      console.log(`Status: ${response.status} ${response.statusText}`);
      
      if (response.status === 200) {
        console.log('✓ Image is accessible\n');
      } else if (response.status === 404) {
        console.log('✗ Image not found (404)\n');
      } else {
        console.log('✗ Unexpected status\n');
      }
    } catch (error) {
      console.log(`✗ Error: ${error.message}\n`);
    }
  }
}

testImages();