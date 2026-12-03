import { useEffect, useState } from 'react';
import { productService, type CatalogFacets } from '../services/productService';

/**
 * Categories and collections that have products on sale.
 * undefined while loading, null when the catalog could not be read.
 */
export function useCatalogFacets(): CatalogFacets | null | undefined {
  const [facets, setFacets] = useState<CatalogFacets | null | undefined>(undefined);

  useEffect(() => {
    let mounted = true;
    productService
      .getCatalogFacets()
      .then(result => {
        if (mounted) setFacets(result);
      })
      .catch(() => {
        if (mounted) setFacets(null);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return facets;
}

/** Keeps the items the catalog has products for; keeps all of them if it could not be read. */
export function withProducts<T>(
  items: T[],
  facets: CatalogFacets | null | undefined,
  key: (item: T) => string,
  pick: (f: CatalogFacets) => Set<string>,
): T[] {
  if (facets === undefined) return [];
  if (facets === null) return items;
  const have = pick(facets);
  return items.filter(item => have.has(key(item)));
}
