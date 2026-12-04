/**
 * Categories that were renamed. Old shop links (bookmarks, ads, search
 * results) still carry the old name, and rows saved before the rename may
 * too, so both are mapped to the current name.
 */
const RENAMED_CATEGORIES: Record<string, string> = {
  Hoodies: 'Cardigans',
};

export function normalizeCategory(category: string): string;
export function normalizeCategory(category: string | null): string | null;
export function normalizeCategory(category: string | null): string | null {
  if (category == null) return category;
  return RENAMED_CATEGORIES[category] ?? category;
}
