import { useState } from 'react';
import { X } from 'lucide-react';
import { Link } from 'react-router-dom';
import FocusTrap from 'focus-trap-react';
import SizeChartTable from './SizeChartTable';
import { getModelForSize, sizeCharts, type ProductSizeChart } from '../../data/sizingData';
import type { Size } from '../../types';
import { useI18n } from '../../lib/i18n';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface SizeGuideModalProps {
  onClose: () => void;
  /** The product's own chart. When unknown, every chart is shown. */
  chart?: ProductSizeChart | null;
  /** The size the shopper picked: its model picture is shown first. */
  selectedSize?: Size | null;
}

export default function SizeGuideModal({ onClose, chart, selectedSize }: SizeGuideModalProps) {
  const { t } = useI18n();
  const charts = chart ? [chart] : Object.values(sizeCharts);
  // Sizes that have a model picture, in chart order.
  const modelSizes = chart ? chart.models.filter(m => m.image).map(m => m.wearing) : [];
  const [shownSize, setShownSize] = useState<Size | null>(() => {
    if (!chart) return null;
    if (selectedSize && getModelForSize(chart, selectedSize)?.image) return selectedSize;
    return selectedSize ? null : modelSizes[0] ?? null;
  });
  const shownModel = getModelForSize(chart, shownSize);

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
              {chart && modelSizes.length > 0 && (
                <section
                  className="mb-8"
                  aria-label={t('Model photos')}
                  data-testid="size-guide-model"
                >
                  <div
                    className="flex flex-wrap items-center gap-2 mb-3"
                    role="group"
                    aria-label={t('See the model for size')}
                  >
                    <span className="text-xs text-navy/60 me-1">{t('Model wearing size')}</span>
                    {modelSizes.map(sz => (
                      <button
                        key={sz}
                        type="button"
                        aria-pressed={shownSize === sz}
                        data-testid="size-guide-model-size"
                        data-size={sz}
                        onClick={() => setShownSize(sz)}
                        className={`min-w-[2.5rem] px-2.5 py-1 text-sm border rounded transition-colors ${
                          shownSize === sz
                            ? 'border-navy bg-navy text-white'
                            : 'border-navy/30 text-navy hover:border-navy'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                  {shownModel?.image ? (
                    <figure>
                      <img
                        key={shownModel.image}
                        src={shownModel.image}
                        alt={t(
                          '{title} size chart, model {height} cm, {weight} kg, wearing size {size}',
                          {
                            title: chart.title,
                            height: shownModel.heightCm,
                            weight: shownModel.weightKg,
                            size: shownModel.wearing,
                          },
                        )}
                        className="w-full h-auto border border-navy/10"
                        data-testid="size-guide-model-image"
                        data-size={shownModel.wearing}
                      />
                      <figcaption className="mt-2 text-sm text-navy">
                        {t('Model {height} cm, {weight} kg, wearing {size}', {
                          height: shownModel.heightCm,
                          weight: shownModel.weightKg,
                          size: shownModel.wearing,
                        })}
                      </figcaption>
                    </figure>
                  ) : (
                    selectedSize && (
                      <p className="text-sm text-navy/70" data-testid="size-guide-no-model">
                        {t(
                          'No model photo in size {size} yet. Pick a size above to see a model, or use the measurements below.',
                          {
                            size: selectedSize,
                          },
                        )}
                      </p>
                    )
                  )}
                </section>
              )}
              <div className="space-y-8">
                {charts.map(c => (
                  <section key={c.id} aria-labelledby={`size-chart-title-${c.id}`}>
                    <h3
                      id={`size-chart-title-${c.id}`}
                      className="text-sm font-semibold text-navy mb-3"
                    >
                      {t(c.title)}
                    </h3>
                    <SizeChartTable chart={c} highlightSize={selectedSize} />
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
