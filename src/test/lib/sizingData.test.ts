import { describe, expect, it } from 'vitest';
import {
  cardiganSizeChart,
  getSizeChartForProduct,
  pantsSizeChart,
  recommendCardiganSize,
  recommendPantsSize,
} from '../../data/sizingData';

describe('size charts', () => {
  it('match the official cardigan chart', () => {
    expect(cardiganSizeChart.rows.map(r => [r.size, r.values])).toEqual([
      ['S', { length: 60, width: 58, sleeve: 45 }],
      ['M', { length: 62, width: 60, sleeve: 45 }],
      ['L', { length: 64, width: 62, sleeve: 45 }],
    ]);
  });

  it('match the official honey denim chart', () => {
    expect(pantsSizeChart.rows.map(r => [r.size, r.values])).toEqual([
      ['30', { length: 98, waist: 40, hip: 54 }],
      ['32', { length: 99, waist: 42.5, hip: 56.5 }],
      ['34', { length: 100, waist: 45, hip: 59 }],
      ['36', { length: 101, waist: 47.5, hip: 61.5 }],
      ['38', { length: 102, waist: 49, hip: 64 }],
    ]);
  });

  it('picks the chart from the product', () => {
    expect(getSizeChartForProduct({ category: 'Hoodies', name: 'Heavy-Ribbed Cardigan' })?.id).toBe(
      'cardigan',
    );
    expect(getSizeChartForProduct({ category: 'Cardigans' })?.id).toBe('cardigan');
    expect(
      getSizeChartForProduct({ category: 'Denim', name: 'HONEY Extra Wide-Leg Denim' })?.id,
    ).toBe('pants');
    expect(getSizeChartForProduct({ category: 'Caps', name: 'Logo cap' })).toBeNull();
    expect(getSizeChartForProduct(null)).toBeNull();
  });
});

describe('size calculator', () => {
  it('recommends a cardigan size from chest', () => {
    expect(recommendCardiganSize(86)?.size).toBe('S');
    expect(recommendCardiganSize(90)?.size).toBe('S');
    expect(recommendCardiganSize(93)?.size).toBe('M');
    expect(recommendCardiganSize(97)?.size).toBe('L');
    const big = recommendCardiganSize(110);
    expect(big?.size).toBe('L');
    expect(big?.aboveRange).toBe(true);
    expect(recommendCardiganSize(Number.NaN)).toBeNull();
  });

  it('recommends a pants size from waist and hip', () => {
    expect(recommendPantsSize(78)?.size).toBe('30');
    expect(recommendPantsSize(80)?.size).toBe('30');
    expect(recommendPantsSize(84)?.size).toBe('32');
    expect(recommendPantsSize(94)?.size).toBe('36');
    expect(recommendPantsSize(97)?.size).toBe('38');
    // Hip can push the size up.
    expect(recommendPantsSize(80, 115)?.size).toBe('34');
    const big = recommendPantsSize(105);
    expect(big?.size).toBe('38');
    expect(big?.aboveRange).toBe(true);
  });
});
