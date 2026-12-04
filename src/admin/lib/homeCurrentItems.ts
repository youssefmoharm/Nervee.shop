import { productService } from '../../services/productService';
import { categories, collections as builtInCollections } from '../../data/products';

/**
 * What each home page section shows on the store right now while the admin
 * has picked nothing (the automatic content), in the shape of the section's
 * item list, so the editor can show it and copy it in for editing.
 */
export interface CurrentItem {
  /** The item as the list stores it. */
  value: Record<string, unknown>;
  label: string;
  /** Photo shown on the store, if any. */
  image: string;
}

const clip = (s: string, max: number) => (s.length > max ? s.slice(0, max).trim() : s);

const products = async (
  load: () => Promise<{ slug: string; name: string; colors: { image: string }[] }[]>,
  max: number,
) =>
  (await load()).slice(0, max).map(p => ({
    value: { product: p.slug, image: '' },
    label: p.name,
    image: p.colors[0]?.image ?? '',
  }));

export const CURRENT_ITEM_LOADERS: Record<string, () => Promise<CurrentItem[]>> = {
  new_drop_items: () => products(() => productService.getNewDrop(), 8),
  best_seller_items: () => products(() => productService.getBestSellers(), 4),
  collection_items: async () =>
    // Like the store: the built-in three when the table is empty or unreadable.
    (
      await productService
        .getCollections()
        .catch(() => [])
        .then(rows => (rows.length > 0 ? rows : builtInCollections))
    ).map(c => ({
      value: {
        title: clip(c.name, 40),
        subtitle: clip(c.tagline ?? '', 80),
        link: `/collections/${c.id}`,
        image: c.image ?? '',
        mobile_image: '',
        image_position: 'center',
      },
      label: c.name,
      image: c.image ?? '',
    })),
  category_items: async () => {
    // The home page lists the first six categories that have products on sale.
    const facets = await productService.getCatalogFacets().catch(() => null);
    return categories
      .slice(1, 7)
      .filter(name => !facets || facets.categories.has(name))
      .map(name => ({
        value: {
          title: clip(name, 40),
          subtitle: '',
          link: `/shop?category=${encodeURIComponent(name)}`,
          image: '',
          mobile_image: '',
          image_position: 'center',
        },
        label: name,
        image: '',
      }));
  },
};
