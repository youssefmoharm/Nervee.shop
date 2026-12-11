import type { Size } from '../types';

/**
 * Garment size charts — the one source of truth for the size guide page,
 * the product-page size guide modal and the size calculator.
 *
 * All values are GARMENT measurements in centimetres, taken flat (one side),
 * copied from the official NERVE size charts:
 *   - "Nerve's rib cardigan" (S / M / L)
 *   - "Nerve's honey denim pants" (30 / 32 / 34 / 36 / 38)
 */

export type SizeChartId = 'cardigan' | 'pants';

export interface SizeChartColumn {
  /** Key into `SizeChartRow.values`. */
  key: string;
  label: string;
}

export interface SizeChartRow {
  size: Size;
  /** Measurement in cm, keyed by column key. */
  values: Record<string, number>;
}

export interface ModelReference {
  heightCm: number;
  weightKg: number;
  wearing: Size;
  /** Size-guide picture of this model wearing `wearing` (chart included). */
  image?: string;
}

export interface ProductSizeChart {
  id: SizeChartId;
  title: string;
  /** How each measurement is taken on the garment. */
  columnNotes: Record<string, string>;
  columns: SizeChartColumn[];
  rows: SizeChartRow[];
  models: ModelReference[];
}

export const cardiganSizeChart: ProductSizeChart = {
  id: 'cardigan',
  title: "Nerve's rib cardigan",
  columns: [
    { key: 'length', label: 'Length' },
    { key: 'width', label: 'Width' },
    { key: 'sleeve', label: 'Sleeve length' },
  ],
  columnNotes: {
    length: 'From the highest point of the shoulder down to the hem.',
    width: 'Straight across the chest, armpit to armpit, laid flat.',
    sleeve: 'From the shoulder seam to the end of the cuff.',
  },
  rows: [
    { size: 'S', values: { length: 60, width: 58, sleeve: 45 } },
    { size: 'M', values: { length: 62, width: 60, sleeve: 45 } },
    { size: 'L', values: { length: 64, width: 62, sleeve: 45 } },
  ],
  models: [
    {
      heightCm: 164,
      weightKg: 54,
      wearing: 'S',
      image: '/assets/images/size-guide/cardigan-s.webp',
    },
    {
      heightCm: 172,
      weightKg: 60,
      wearing: 'M',
      image: '/assets/images/size-guide/cardigan-m.webp',
    },
    {
      heightCm: 181,
      weightKg: 75,
      wearing: 'L',
      image: '/assets/images/size-guide/cardigan-l.webp',
    },
  ],
};

export const pantsSizeChart: ProductSizeChart = {
  id: 'pants',
  title: "Nerve's honey denim pants",
  columns: [
    { key: 'length', label: 'Length' },
    { key: 'waist', label: 'Waist' },
    { key: 'hip', label: 'Hip' },
  ],
  columnNotes: {
    length: 'From the top of the waistband down to the hem.',
    waist: 'Straight across the top of the waistband, laid flat.',
    hip: 'Straight across the widest part of the hips, laid flat.',
  },
  rows: [
    { size: '30', values: { length: 98, waist: 40, hip: 54 } },
    { size: '32', values: { length: 99, waist: 42.5, hip: 56.5 } },
    { size: '34', values: { length: 100, waist: 45, hip: 59 } },
    { size: '36', values: { length: 101, waist: 47.5, hip: 61.5 } },
    // The chart's last row is printed as "37"; the store sells this size as 38.
    { size: '38', values: { length: 102, waist: 49, hip: 64 } },
  ],
  models: [
    {
      heightCm: 167,
      weightKg: 47,
      wearing: '30',
      image: '/assets/images/size-guide/pants-30.webp',
    },
    {
      heightCm: 150,
      weightKg: 50,
      wearing: '32',
      image: '/assets/images/size-guide/pants-32.webp',
    },
    {
      heightCm: 183,
      weightKg: 81,
      wearing: '36',
      image: '/assets/images/size-guide/pants-36.webp',
    },
    {
      heightCm: 172,
      weightKg: 60,
      wearing: '38',
      image: '/assets/images/size-guide/pants-38.webp',
    },
  ],
};

export const sizeCharts: Record<SizeChartId, ProductSizeChart> = {
  cardigan: cardiganSizeChart,
  pants: pantsSizeChart,
};

/**
 * Picks the chart for a product. Category names are matched loosely so both
 * the current "Hoodies" category and its "Cardigans" rename resolve.
 */
export function getSizeChartForProduct(
  product?: {
    category?: string | null;
    name?: string | null;
    slug?: string | null;
  } | null,
): ProductSizeChart | null {
  if (!product) return null;
  const text = `${product.category ?? ''} ${product.name ?? ''} ${
    product.slug ?? ''
  }`.toLowerCase();
  if (/cardigan|hoodie/.test(text)) return cardiganSizeChart;
  if (/denim|pant|jean/.test(text)) return pantsSizeChart;
  return null;
}

/** The chart's model wearing `size`, if one was photographed in it. */
export function getModelForSize(
  chart: ProductSizeChart | null | undefined,
  size: Size | null | undefined,
): ModelReference | null {
  if (!chart || !size) return null;
  return chart.models.find(m => m.wearing === size) ?? null;
}

/** Formats a cm value the way the chart prints it (42.5, not 42.50). */
export function formatCm(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export interface MaterialFitGuide {
  material: string;
  description: string;
  careNotes: string;
  fitTendency: 'runs-small' | 'true-to-size' | 'runs-large' | 'oversized';
}

export const materialFitGuides: Record<string, MaterialFitGuide> = {
  cotton: {
    material: 'Cotton',
    description: '100% Cotton - Breathable and comfortable for everyday wear',
    careNotes:
      'Cotton may shrink by 2-3% after first wash. We recommend washing in cold water and air drying for best results.',
    fitTendency: 'true-to-size',
  },
  'cotton-blend': {
    material: 'Cotton Blend',
    description: 'Cotton blend with polyester - Durable and easy to care for',
    careNotes:
      'Blend fabric is more stable and resistant to shrinkage. Wash in warm water and tumble dry on low.',
    fitTendency: 'true-to-size',
  },
  'poly-blend': {
    material: 'Polyester Blend',
    description: 'Polyester blend - Wrinkle-resistant and long-lasting',
    careNotes: 'Minimal shrinkage. Machine wash warm and tumble dry. Avoid high heat.',
    fitTendency: 'true-to-size',
  },
};

export const faqItems = [
  {
    question: 'How do I measure my size?',
    answer:
      'Use a soft measuring tape over light clothing. For the cardigan, measure around the fullest part of your chest. For pants, measure around your natural waist and around the fullest part of your hips. Our charts list the garment laid flat, so the calculator doubles the flat width to compare it with your body.',
  },
  {
    question: 'Do your items shrink?',
    answer:
      '100% cotton items may shrink 2-3% after the first wash. Blended fabrics are more stable. We recommend washing in cold water and air drying to minimize shrinkage.',
  },
  {
    question: 'Which size should I choose?',
    answer:
      'Each size chart shows what our models wear next to their height and weight. The rib cardigan has a relaxed cut, so take your usual size, or size down for a closer fit. The honey denim pants follow your waist size.',
  },
  {
    question: 'Can I exchange for a different size?',
    answer:
      'Yes. Size exchanges are free within 7 days of receiving your order. Contact us with your order number to arrange one.',
  },
  {
    question: 'How long does it take to deliver?',
    answer: 'Standard delivery takes 4–7 days. See our Shipping page for details.',
  },
];

/**
 * Room the rib cardigan is cut with over the body at the chest (cm, full
 * circumference). Derived from the chart's own model references: each model's
 * typical chest sits roughly 26–30 cm under the garment's chest (width × 2).
 */
export const CARDIGAN_CHEST_EASE_CM = 26;

export interface SizeRecommendation {
  size: Size;
  /** True when the body is larger than the biggest size in the chart. */
  aboveRange: boolean;
  reason: string;
}

/**
 * Cardigan: the smallest size whose garment chest (width × 2) leaves at least
 * {@link CARDIGAN_CHEST_EASE_CM} of room over the body chest.
 */
export function recommendCardiganSize(chestCm: number): SizeRecommendation | null {
  if (!Number.isFinite(chestCm) || chestCm <= 0) return null;
  const rows = cardiganSizeChart.rows;
  const match = rows.find(r => r.values.width * 2 - CARDIGAN_CHEST_EASE_CM >= chestCm);
  if (match) {
    return {
      size: match.size,
      aboveRange: false,
      reason: `Size ${match.size} measures ${
        match.values.width * 2
      } cm around the chest, a relaxed fit over your ${formatCm(chestCm)} cm chest.`,
    };
  }
  const largest = rows[rows.length - 1];
  return {
    size: largest.size,
    aboveRange: true,
    reason: `Size ${largest.size} is our largest. It measures ${
      largest.values.width * 2
    } cm around the chest, so it will fit closer than intended.`,
  };
}

/**
 * Pants: the smallest size whose garment waist (flat × 2) fits the body waist
 * and whose garment hip (flat × 2) fits the body hip.
 */
export function recommendPantsSize(waistCm: number, hipCm?: number): SizeRecommendation | null {
  if (!Number.isFinite(waistCm) || waistCm <= 0) return null;
  const hip = hipCm && Number.isFinite(hipCm) && hipCm > 0 ? hipCm : 0;
  const rows = pantsSizeChart.rows;
  const match = rows.find(r => r.values.waist * 2 >= waistCm && r.values.hip * 2 >= hip);
  if (match) {
    return {
      size: match.size,
      aboveRange: false,
      reason: `Size ${match.size} measures ${formatCm(
        match.values.waist * 2,
      )} cm around the waist and ${formatCm(match.values.hip * 2)} cm around the hips.`,
    };
  }
  const largest = rows[rows.length - 1];
  return {
    size: largest.size,
    aboveRange: true,
    reason: `Size ${largest.size} is our largest. It measures ${formatCm(
      largest.values.waist * 2,
    )} cm around the waist and ${formatCm(
      largest.values.hip * 2,
    )} cm around the hips, which is under your measurements.`,
  };
}
