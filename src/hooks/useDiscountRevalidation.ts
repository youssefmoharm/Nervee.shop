import { useEffect, useRef } from 'react';
import {
  discountService,
  isRestrictedDiscount,
  type DiscountCode,
  type DiscountResult,
} from '../services/discountService';

/**
 * Codes limited to some categories or products discount only the eligible
 * lines, so the eligible amount must be re-read from the server whenever the
 * cart changes. Unrestricted codes are recalculated locally from the subtotal
 * and need no request. The server re-prices again in place_order.
 */
export function useDiscountRevalidation(
  discount: DiscountCode | null | undefined,
  lines: { productId: string; quantity: number }[],
  subtotal: number,
  onResult: (result: DiscountResult) => void,
) {
  const signature = lines
    .map(l => `${l.productId}:${l.quantity}`)
    .sort()
    .join('|');
  const callback = useRef(onResult);
  callback.current = onResult;
  const restricted = isRestrictedDiscount(discount);
  const code = discount?.code ?? '';
  const basis = discount?.basis_subtotal;

  useEffect(() => {
    if (!restricted || !code || lines.length === 0) return;
    // Already validated against this exact cart total: nothing to refresh.
    if (basis === subtotal) return;
    let alive = true;
    void discountService.validate(code, subtotal, discountService.toItems(lines)).then(result => {
      if (alive) callback.current(result);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `signature` stands in for `lines`
  }, [restricted, code, signature, subtotal, basis]);
}
