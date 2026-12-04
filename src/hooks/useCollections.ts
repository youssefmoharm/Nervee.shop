import { useEffect, useState } from 'react';
import type { Collection } from '../types';
import { collections as fallbackCollections } from '../data/products';
import { productService } from '../services/productService';

/**
 * The three collections as stored in the database (name, tagline, photo).
 * Starts with the built-in copy so the section renders at once, then switches
 * to the database rows; keeps the built-in copy if the read fails.
 */
export function useCollections(): Collection[] {
  const [collections, setCollections] = useState<Collection[]>(fallbackCollections);

  useEffect(() => {
    let mounted = true;
    Promise.resolve()
      .then(() => productService.getCollections())
      .then(rows => {
        if (mounted && rows.length > 0) setCollections(rows);
      })
      .catch(() => {
        /* keep the built-in copy */
      });
    return () => {
      mounted = false;
    };
  }, []);

  return collections;
}
