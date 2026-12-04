import { Link } from 'react-router-dom';
import { RefreshCw, Truck } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import {
  DELIVERY_TEXT,
  DELIVERY_TITLE,
  EXCHANGE_TEXT,
  EXCHANGE_TITLE,
} from '../../lib/storePolicies';

interface PolicyNotesProps {
  /** Which notes to show; both by default. */
  show?: Array<'delivery' | 'exchange'>;
  /** Light text for dark backgrounds. */
  tone?: 'dark' | 'light';
  /** Adds a link to the exchange policy. */
  withPolicyLink?: boolean;
  className?: string;
}

/** Delivery window and free size exchange, worded the same everywhere. */
export default function PolicyNotes({
  show = ['delivery', 'exchange'],
  tone = 'dark',
  withPolicyLink = false,
  className = '',
}: PolicyNotesProps) {
  const { t } = useI18n();
  const strong = tone === 'dark' ? 'text-navy' : 'text-white';
  const soft = tone === 'dark' ? 'text-navy/60' : 'text-white/70';
  const rule = tone === 'dark' ? 'border-navy/10' : 'border-white/15';

  return (
    <ul className={`divide-y ${rule} border-y ${rule} ${className}`} data-testid="policy-notes">
      {show.includes('delivery') && (
        <li className="flex items-start gap-3 py-3" data-testid="policy-delivery">
          <Truck className={`w-4 h-4 mt-0.5 shrink-0 ${strong}`} aria-hidden="true" />
          <div>
            <p className={`text-[11px] font-semibold uppercase tracking-widest2 ${strong}`}>
              {t(DELIVERY_TITLE)}
            </p>
            <p className={`text-xs mt-0.5 ${soft}`}>{t(DELIVERY_TEXT)}</p>
          </div>
        </li>
      )}
      {show.includes('exchange') && (
        <li className="flex items-start gap-3 py-3" data-testid="policy-exchange">
          <RefreshCw className={`w-4 h-4 mt-0.5 shrink-0 ${strong}`} aria-hidden="true" />
          <div>
            <p className={`text-[11px] font-semibold uppercase tracking-widest2 ${strong}`}>
              {t(EXCHANGE_TITLE)}
            </p>
            <p className={`text-xs mt-0.5 ${soft}`}>
              {t(EXCHANGE_TEXT)}
              {withPolicyLink && (
                <>
                  {' '}
                  <Link to="/returns" className="underline underline-offset-2">
                    {t('Exchange policy')}
                  </Link>
                </>
              )}
            </p>
          </div>
        </li>
      )}
    </ul>
  );
}
