// Test the actual slider images with correct filenames
const SUPABASE_URL = 'https://gfmxvvjqlhrnmidutjwx.supabase.co';
const BUCKET = 'product-images';

const sliderImages = [
  'slide 1.jpeg',
  'slide 2.jpeg',
  'slide 3.jpeg',
  'slide 4.jpeg'
];

async function testImages() {
  console.log('Testing current slider image accessibility...\n');
  console.log('=============================================\n');
  
  for (const filename of sliderImages) {
    const encodedFilename = encodeURIComponent(filename);
    const url = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/slider/${encodedFilename}`;
    const plainUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/slider/${filename}`;
    
    console.log(`Filename: "${filename}"`);
    console.log(`Encoded: "${encodedFilename}"`);
    console.log(`URL with encoding: ${url}`);
    console.log(`URL without encoding: ${plainUrl}`);
    
    try {
      console.log('\nTrying with encoding...');
      const response1 = await fetch(url, { method: 'HEAD' });
      console.log(`Status: ${response1.status} ${response1.statusText}`);
      
      console.log('\nTrying without encoding...');
      const response2 = await fetch(plainUrl, { method: 'HEAD' });
      console.log(`Status: ${response2.status} ${response2.statusText}`);
      
    } catch (error) {
      console.log(`✗ Error: ${error.message}`);
    }
    
    console.log('\n' + '='.repeat(80) + '\n');
  }
}

testImages().catch(console.error);