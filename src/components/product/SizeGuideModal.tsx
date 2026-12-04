import { X } from 'lucide-react';
import { Link } from 'react-router-dom';
import FocusTrap from 'focus-trap-react';
import SizeChartTable from './SizeChartTable';
import { sizeCharts, type ProductSizeChart } from '../../data/sizingData';
import { useI18n } from '../../lib/i18n';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface SizeGuideModalProps {
  onClose: () => void;
  /** The product's own chart. When unknown, every chart is shown. */
  chart?: ProductSizeChart | null;
}

export default function SizeGuideModal({ onClose, chart }: SizeGuideModalProps) {
  const { t } = useI18n();
  const charts = chart ? [chart] : Object.values(sizeCharts);

  useEscapeKey(true, onClose);

  return (
    <FocusTrap active onClickOutside={onClose}>
      <div className="contents">
        <div className="fixed inset-0 z-[100] flex items-center justify-center px-4">
          <button
            type="button"
            aria-label={t('Close size guide')}
            className="absolute inset-0 bg-navy/60 border-0 p-0"
            onClick={onClose}
          />
          {/* White panel states its own foreground (the app body is text-paper). */}
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="size-guide-title"
            className="relative bg-white text-navy max-w-lg w-full max-h-[85vh] overflow-y-auto"
          >
            <div className="sticky top-0 bg-white flex items-center justify-between px-6 py-5 border-b border-navy/10">
              <h2 id="size-guide-title" className="nv-heading text-2xl">
                {t('Size Guide')}
              </h2>
              <button aria-label={t('Close')} onClick={onClose} className="p-1 hover:opacity-60">
                <X size={20} />
              </button>
            </div>
            <div className="p-6">
              <p className="text-sm text-navy/60 mb-5">
                {t(
                  'All measurements are of the garment in centimeters, taken flat. Compare them with a piece you already own, or use the size calculator on our Size Guide page.',
                )}
              </p>
              <div className="space-y-8">
                {charts.map(c => (
                  <section key={c.id} aria-labelledby={`size-chart-title-${c.id}`}>
                    <h3
                      id={`size-chart-title-${c.id}`}
                      className="text-sm font-semibold text-navy mb-3"
                    >
                      {t(c.title)}
                    </h3>
                    <SizeChartTable chart={c} />
                    <div className="mt-4 space-y-2 text-sm text-navy/70">
                      <p>
                        <strong className="text-navy">{t('How we measure:')}</strong>
                      </p>
                      {c.columns.map(col => (
                        <p key={col.key}>
                          <strong className="text-navy">{t(col.label)}</strong> —{' '}
                          {t(c.columnNotes[col.key])}
                        </p>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <Link
                to="/size-guide"
                onClick={onClose}
                className="mt-6 inline-block text-sm underline text-navy hover:opacity-70"
              >
                {t('Find your size with the size calculator')}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </FocusTrap>
  );
}
