import { Link } from 'react-router-dom';
import { safeImageSrc } from '../lib/images';
import { collections } from '../data/products';
import { useSEO } from '../lib/seo';
import { useI18n } from '../lib/i18n';
import { useCatalogFacets, withProducts } from '../hooks/useCatalogFacets';

export default function Collections() {
  const { t } = useI18n();
  const facets = useCatalogFacets();
  const visible = withProducts(
    collections,
    facets,
    c => c.id,
    f => f.collectionIds,
  );
  useSEO({
    title: 'Collections | NERVE Streetwear',
    description:
      "Explore NERVE's curated collections — core essentials, limited archive drops, and pieces built for movement.",
  });
  return (
    <div className="bg-navy min-h-screen pt-24 md:pt-28">
      <div className="px-5 md:px-8 py-10 md:py-16">
        <p className="nv-eyebrow text-silver mb-2">{t('Curated Edits')}</p>
        <h1 className="nv-heading text-5xl md:text-8xl">{t('Collections')}</h1>
      </div>
      {facets !== undefined && visible.length === 0 && (
        <div className="px-5 md:px-8 pb-16">
          <p className="text-silver mb-6">{t('No collections are available right now.')}</p>
          <Link
            to="/shop"
            className="text-xs font-semibold uppercase tracking-widest2 underline underline-offset-4"
          >
            {t('Shop all')}
          </Link>
        </div>
      )}
      <div className="grid md:grid-cols-3 gap-1 px-1 pb-1">
        {visible.map(c => (
          <Link
            key={c.id}
            to={`/collections/${c.id}`}
            className="group relative aspect-[3/4] overflow-hidden block"
          >
            <img
              decoding="async"
              loading="lazy"
              src={safeImageSrc(c.image)}
              alt={c.name}
              className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-navy/90 via-navy/10 to-transparent" />
            <div className="absolute bottom-0 start-0 p-6">
              <p className="nv-eyebrow text-silver mb-1">{c.tagline}</p>
              <h2 className="nv-heading text-3xl mb-3">{c.name}</h2>
              <span className="text-xs font-semibold uppercase tracking-widest2 underline underline-offset-4 opacity-0 group-hover:opacity-100 transition-opacity">
                {t('Shop Now')}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
