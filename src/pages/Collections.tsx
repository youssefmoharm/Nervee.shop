import { useSEO } from '../lib/seo';
import { useI18n } from '../lib/i18n';
import { useCatalogFacets } from '../hooks/useCatalogFacets';
import { useCollections } from '../hooks/useCollections';
import CollectionPanels from '../components/home/CollectionPanels';

export default function Collections() {
  const { t } = useI18n();
  const facets = useCatalogFacets();
  const collections = useCollections();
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
      <div className="px-1 pb-1">
        <CollectionPanels collections={collections} facets={facets} as="h2" />
      </div>
    </div>
  );
}
