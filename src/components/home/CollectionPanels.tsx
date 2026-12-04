import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Collection } from '../../types';
import type { CatalogFacets } from '../../services/productService';
import { optimizedSrcSet, optimizedUrl } from '../../services/variantImageService';
import { safeImageSrc } from '../../lib/images';
import { useI18n } from '../../lib/i18n';

const PANEL_SIZES = '(min-width: 768px) 33vw, 100vw';

/**
 * A collection opens its page only when it has products on sale. While the
 * catalog loads, or if it could not be read, the link is kept.
 */
export function collectionHasProducts(id: string, facets: CatalogFacets | null | undefined) {
  if (!facets) return true;
  return facets.collectionIds.has(id);
}

function PanelPhoto({ src, alt }: { src: string; alt: string }) {
  const original = safeImageSrc(src);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [useOriginal, setUseOriginal] = useState(false);

  if (failed || !original) {
    return (
      <div
        className="absolute inset-0 flex items-center justify-center bg-navy-2"
        data-testid="collection-photo-fallback"
        aria-hidden="true"
      >
        <span className="nv-heading text-2xl text-white/15">NERVE</span>
      </div>
    );
  }

  return (
    <>
      {!loaded && <div className="absolute inset-0 animate-pulse bg-navy-2" aria-hidden="true" />}
      <img
        src={useOriginal ? original : optimizedUrl(original, 960)}
        srcSet={useOriginal ? undefined : optimizedSrcSet(original, 1280)}
        sizes={PANEL_SIZES}
        alt={alt}
        width={960}
        height={1280}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => (useOriginal ? setFailed(true) : setUseOriginal(true))}
        data-testid="collection-photo"
        className={`absolute inset-0 h-full w-full object-cover object-center transition-[transform,opacity] duration-[1200ms] ease-out group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </>
  );
}

interface CollectionPanelsProps {
  collections: Collection[];
  facets: CatalogFacets | null | undefined;
  /** Heading level of each collection name (h2 on its own page, h3 inside a section). */
  as?: 'h2' | 'h3';
}

/** Three tall photo panels, one per collection, side by side from tablet up. */
export default function CollectionPanels({
  collections,
  facets,
  as: Heading = 'h3',
}: CollectionPanelsProps) {
  const { t } = useI18n();

  return (
    <div className="grid grid-cols-1 gap-1 sm:grid-cols-3" data-testid="collection-panels">
      {collections.map(c => {
        const open = collectionHasProducts(c.id, facets);
        const body = (
          <>
            <PanelPhoto src={c.image} alt={c.name} />
            <div
              className="absolute inset-0 bg-gradient-to-t from-navy/90 via-navy/20 to-transparent"
              aria-hidden="true"
            />
            <div className="absolute bottom-0 start-0 end-0 p-5 md:p-7">
              <p className="nv-eyebrow text-white/80 mb-1.5">{c.tagline}</p>
              <Heading className="nv-heading text-3xl md:text-4xl text-white">{c.name}</Heading>
              <span
                className={`mt-3 inline-block text-[11px] font-semibold uppercase tracking-widest2 ${
                  open
                    ? 'text-white underline underline-offset-4 decoration-white/40 transition-colors group-hover:decoration-white'
                    : 'text-white/60'
                }`}
              >
                {open ? t('Shop now') : t('Coming soon')}
              </span>
            </div>
          </>
        );

        const frame = 'group relative block overflow-hidden bg-navy-2 aspect-[4/5] sm:aspect-[3/4]';

        return open ? (
          <Link
            key={c.id}
            to={`/collections/${c.id}`}
            className={`${frame} focus-visible:outline focus-visible:outline-2 focus-visible:outline-white focus-visible:-outline-offset-4`}
            data-testid={`collection-panel-${c.id}`}
          >
            {body}
          </Link>
        ) : (
          <div
            key={c.id}
            className={frame}
            data-testid={`collection-panel-${c.id}`}
            aria-label={`${c.name}: ${t('Coming soon')}`}
            role="group"
          >
            {body}
          </div>
        );
      })}
    </div>
  );
}
