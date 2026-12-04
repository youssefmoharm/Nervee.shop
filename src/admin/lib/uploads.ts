import { supabase } from '../../lib/supabase';
import { toAdminError } from './rpc';

/** Buckets and limits match migration 082 (5 MB, JPEG/PNG/WebP/AVIF). */
export type ImageBucket = 'product-images' | 'collection-images' | 'content-images';

const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
};
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const IMAGE_ACCEPT = Object.keys(TYPES).join(',');

export function validateImage(file: File): string | null {
  if (!TYPES[file.type]) return `${file.name}: use a JPG, PNG, WebP or AVIF image.`;
  if (file.size > MAX_IMAGE_BYTES)
    return `${file.name}: ${(file.size / 1024 / 1024).toFixed(1)} MB is over the 5 MB limit.`;
  return null;
}

function safeSegment(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'item'
  );
}

/**
 * Uploads one image under a unique name (never overwrites) and returns its
 * public URL. Storage policies decide who may write each bucket.
 */
export async function uploadImage(
  bucket: ImageBucket,
  folder: string,
  file: File,
): Promise<string> {
  const problem = validateImage(file);
  if (problem) throw toAdminError({ code: '22023', message: problem });
  const ext = TYPES[file.type];
  const unique = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const path = `${folder.split('/').map(safeSegment).join('/')}/${unique}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    cacheControl: '31536000',
    upsert: false,
    contentType: file.type,
  });
  if (error) throw toAdminError(error);
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}
