import { ArrowRight, Instagram } from 'lucide-react';
import ContentLink from '../ui/ContentLink';
import ResponsiveImage, { toObjectPosition } from '../ui/ResponsiveImage';
import { safeLink, type SectionTile, type SocialPost } from '../../lib/siteContent';
import { useI18n } from '../../lib/i18n';

/** Tiles the admin added (title and link required); anything unsafe or incomplete is left out. */
export function usableTiles(items: SectionTile[]): SectionTile[] {
  return items.filter(
    t => typeof t.title === 'string' && t.title.trim() && safeLink(t.link) !== null,
  );
}

/** Photos the admin added; a photo needs a safe image URL. */
export function usablePosts(items: SocialPost[]): SocialPost[] {
  return items.filter(p => safeLink(p.image) !== null);
}

/**
 * Admin-picked photo tiles for Collections and Shop by category. A tile
 * without a photo keeps the store's checker pattern.
 */
export function TileGrid({
  tiles,
  gridClass,
  aspectClass,
  sizes,
  testId,
  tone = 'light',
}: {
  tiles: SectionTile[];
  gridClass: string;
  aspectClass: string;
  sizes: string;
  testId: string;
  tone?: 'light' | 'dark';
}) {
  return (
    <ul className={gridClass} data-testid={testId}>
      {tiles.map((tile, i) => {
        const image = safeLink(tile.image);
        const mobile = safeLink(tile.mobile_image);
        return (
          <li key={`${i}-${tile.title}`}>
            <ContentLink
              to={tile.link}
              className={`group relative ${aspectClass} overflow-hidden block bg-navy focus-visible:outline focus-visible:outline-2 ${
                tone === 'dark' ? 'focus-visible:outline-white' : 'focus-visible:outline-navy'
              } focus-visible:outline-offset-4`}
            >
              {image || mobile ? (
                <ResponsiveImage
                  desktopSrc={image}
                  mobileSrc={mobile}
                  alt=""
                  fit="cover"
                  position={toObjectPosition(tile.image_position)}
                  desktopSizes={sizes}
                  mobileSizes={sizes}
                  maxWidth={1280}
                  className="absolute inset-0 transition-transform duration-700 ease-out group-hover:scale-[1.04] motion-reduce:group-hover:scale-100"
                  testId={`${testId}-image`}
                />
              ) : (
                <div
                  className={`absolute inset-0 ${
                    i % 2 === 0 ? 'nv-checker-inv' : 'nv-checker'
                  } opacity-25`}
                  aria-hidden="true"
                />
              )}
              <div
                className="absolute inset-0 bg-gradient-to-t from-navy/80 via-navy/20 to-transparent group-hover:from-navy/60 transition-colors duration-500"
                aria-hidden="true"
              />
              <div className="absolute inset-0 flex flex-col justify-end p-4">
                <span className="nv-heading text-xl md:text-2xl text-white leading-tight">
                  {tile.title}
                </span>
                {tile.subtitle && (
                  <span className="mt-1 text-xs text-white/80 line-clamp-2">{tile.subtitle}</span>
                )}
              </div>
              <span
                className="absolute bottom-4 end-4 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                aria-hidden="true"
              >
                <ArrowRight size={16} />
              </span>
            </ContentLink>
          </li>
        );
      })}
    </ul>
  );
}

/** Admin-picked photos for Nerve in the wild; each opens its post, or the profile. */
export function SocialGrid({ posts, profile }: { posts: SocialPost[]; profile: string | null }) {
  const { t } = useI18n();
  return (
    <ul className="grid grid-cols-3 md:grid-cols-6 gap-1.5" data-testid="in-the-wild-photos">
      {posts.map((post, i) => {
        const href = safeLink(post.link) ?? profile;
        const label = post.caption?.trim() || `${t('Nerve in the Wild')} ${i + 1}`;
        const body = (
          <>
            <ResponsiveImage
              desktopSrc={safeLink(post.image)}
              alt={href ? '' : label}
              fit="cover"
              desktopSizes="(min-width: 768px) 16vw, 33vw"
              mobileSizes="33vw"
              maxWidth={640}
              className="absolute inset-0 transition-transform duration-700 ease-out group-hover:scale-[1.05] motion-reduce:group-hover:scale-100"
              testId="in-the-wild-photo"
            />
            {href && (
              <div
                className="absolute inset-0 flex items-center justify-center bg-navy/0 text-white opacity-0 group-hover:bg-navy/40 group-hover:opacity-100 transition"
                aria-hidden="true"
              >
                <Instagram size={22} strokeWidth={1.5} />
              </div>
            )}
            {post.caption && (
              <span className="absolute bottom-2 start-2 end-2 truncate text-[11px] nv-eyebrow text-white drop-shadow">
                {post.caption}
              </span>
            )}
          </>
        );
        const cls =
          'group aspect-square overflow-hidden block bg-navy-2 relative focus-visible:outline focus-visible:outline-2 focus-visible:outline-white';
        return (
          <li key={`${i}-${post.image}`}>
            {href ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className={cls}
                aria-label={`${label} (${t('Open Instagram')})`}
              >
                {body}
              </a>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
