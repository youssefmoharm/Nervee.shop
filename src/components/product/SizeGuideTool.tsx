import { useState } from 'react';
import { X, Check } from 'lucide-react';
import {
  materialFitGuides,
  faqItems,
  recommendCardiganSize,
  recommendPantsSize,
  sizeCharts,
  type SizeChartId,
  type SizeRecommendation,
} from '../../data/sizingData';
import SizeChartTable from './SizeChartTable';
import { useI18n } from '../../lib/i18n';

interface SizeGuideToolProps {
  isOpen: boolean;
  onClose: () => void;
  productMaterial?: string;
  /** Which product's chart to start on. */
  initialChart?: SizeChartId;
}

type MeasurementUnit = 'cm' | 'inches';

export default function SizeGuideTool({
  isOpen,
  onClose,
  productMaterial,
  initialChart = 'cardigan',
}: SizeGuideToolProps) {
  const { t } = useI18n();
  const [step, setStep] = useState<'form' | 'result'>('form');
  const [chartId, setChartId] = useState<SizeChartId>(initialChart);
  const [unit, setUnit] = useState<MeasurementUnit>('cm');
  const [chest, setChest] = useState('');
  const [waist, setWaist] = useState('');
  const [hip, setHip] = useState('');
  const [recommendation, setRecommendation] = useState<SizeRecommendation | null>(null);
  const chart = sizeCharts[chartId];

  if (!isOpen) return null;

  const inchesToCm = (inches: number) => inches * 2.54;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const toCm = (value: string) => {
      const n = parseFloat(value);
      return unit === 'inches' ? inchesToCm(n) : n;
    };

    const rec =
      chartId === 'cardigan'
        ? recommendCardiganSize(toCm(chest))
        : recommendPantsSize(toCm(waist), hip ? toCm(hip) : undefined);
    if (!rec) return;
    setRecommendation(rec);
    setStep('result');
  };

  const resetForm = () => {
    setStep('form');
    setChest('');
    setWaist('');
    setHip('');
  };

  const unitLabel = unit === 'cm' ? 'cm' : 'in';
  const inputClass =
    'flex-1 px-3 py-2 border border-navy/20 rounded focus:outline-none focus:ring-2 focus:ring-navy';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      {/* The white panel states its own foreground so the tool renders correctly
          no matter which page (or theme) it is mounted from. */}
      <div className="bg-white text-navy rounded-lg w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 md:p-6 border-b border-navy/10">
          <h2 className="text-xl md:text-2xl font-bold text-navy">{t('Find Your Size')}</h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-navy/10 rounded-full transition-colors"
            aria-label={t('Close modal')}
          >
            <X size={24} />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6">
          {step === 'form' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-semibold text-navy mb-4">
                  {t('Enter Your Measurements')}
                </h3>

                {/* Product picker */}
                <div className="flex gap-2 mb-4" role="group" aria-label={t('Product')}>
                  {(Object.keys(sizeCharts) as SizeChartId[]).map(id => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={chartId === id}
                      onClick={() => {
                        setChartId(id);
                        resetForm();
                      }}
                      className={`px-4 py-2 rounded font-medium transition-colors ${
                        chartId === id ? 'bg-navy text-white' : 'bg-mist text-navy hover:bg-mist/75'
                      }`}
                    >
                      {t(id === 'cardigan' ? 'Rib cardigan' : 'Honey denim pants')}
                    </button>
                  ))}
                </div>

                {/* Unit toggle */}
                <div className="flex gap-2 mb-6">
                  <button
                    type="button"
                    aria-pressed={unit === 'cm'}
                    onClick={() => setUnit('cm')}
                    className={`px-4 py-2 rounded font-medium transition-colors ${
                      unit === 'cm' ? 'bg-navy text-white' : 'bg-mist text-navy hover:bg-mist/75'
                    }`}
                  >
                    {t('Centimeters')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={unit === 'inches'}
                    onClick={() => setUnit('inches')}
                    className={`px-4 py-2 rounded font-medium transition-colors ${
                      unit === 'inches'
                        ? 'bg-navy text-white'
                        : 'bg-mist text-navy hover:bg-mist/75'
                    }`}
                  >
                    {t('Inches')}
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                  {chartId === 'cardigan' ? (
                    <div>
                      <label
                        htmlFor="chest-input"
                        className="block text-sm font-medium text-navy mb-1"
                      >
                        {t('Chest Measurement')}
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="chest-input"
                          type="number"
                          inputMode="decimal"
                          min="1"
                          step="any"
                          value={chest}
                          onChange={e => setChest(e.target.value)}
                          placeholder={unit === 'cm' ? 'e.g., 90' : 'e.g., 35'}
                          className={inputClass}
                          required
                        />
                        <span className="px-3 py-2 bg-mist text-navy font-medium rounded">
                          {unitLabel}
                        </span>
                      </div>
                      <p className="text-xs text-navy/60 mt-1">
                        {t('Measure around the fullest part of your chest, keeping the tape level')}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label
                          htmlFor="waist-input"
                          className="block text-sm font-medium text-navy mb-1"
                        >
                          {t('Waist Measurement')}
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="waist-input"
                            type="number"
                            inputMode="decimal"
                            min="1"
                            step="any"
                            value={waist}
                            onChange={e => setWaist(e.target.value)}
                            placeholder={unit === 'cm' ? 'e.g., 82' : 'e.g., 32'}
                            className={inputClass}
                            required
                          />
                          <span className="px-3 py-2 bg-mist text-navy font-medium rounded">
                            {unitLabel}
                          </span>
                        </div>
                        <p className="text-xs text-navy/60 mt-1">
                          {t('Measure around your natural waist, where you wear your jeans')}
                        </p>
                      </div>
                      <div>
                        <label
                          htmlFor="hip-input"
                          className="block text-sm font-medium text-navy mb-1"
                        >
                          {t('Hip Measurement (optional)')}
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="hip-input"
                            type="number"
                            inputMode="decimal"
                            min="1"
                            step="any"
                            value={hip}
                            onChange={e => setHip(e.target.value)}
                            placeholder={unit === 'cm' ? 'e.g., 100' : 'e.g., 39'}
                            className={inputClass}
                          />
                          <span className="px-3 py-2 bg-mist text-navy font-medium rounded">
                            {unitLabel}
                          </span>
                        </div>
                        <p className="text-xs text-navy/60 mt-1">
                          {t('Measure around the fullest part of your hips')}
                        </p>
                      </div>
                    </>
                  )}

                  <button
                    type="submit"
                    className="w-full bg-navy text-white py-3 rounded font-semibold hover:bg-navy-2 transition-colors"
                  >
                    {t('Get Size Recommendation')}
                  </button>
                </form>
              </div>

              {/* Size Chart Preview */}
              <div>
                <h3 className="text-lg font-semibold text-navy mb-1">{t('Size Chart')}</h3>
                <p className="text-xs text-navy/60 mb-3">
                  {t('{title}: garment measurements in cm, taken flat', { title: chart.title })}
                </p>
                <SizeChartTable variant="tool" chart={chart} />
              </div>

              {/* Material fit guide */}
              {productMaterial && materialFitGuides[productMaterial.toLowerCase()] && (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                  <h4 className="font-semibold text-navy mb-2">{t('Material Information')}</h4>
                  <p className="text-sm text-navy/80">
                    {materialFitGuides[productMaterial.toLowerCase()]?.description}
                  </p>
                  <p className="text-xs text-navy/70 mt-2">
                    {materialFitGuides[productMaterial.toLowerCase()]?.careNotes}
                  </p>
                </div>
              )}

              {/* FAQ */}
              <div>
                <h3 className="text-lg font-semibold text-navy mb-4">
                  {t('Frequently Asked Questions')}
                </h3>
                <div className="space-y-3">
                  {faqItems.slice(0, 2).map((item, i) => (
                    <details
                      key={i}
                      className="border border-navy/10 rounded-lg p-3 cursor-pointer group"
                    >
                      <summary className="font-medium text-navy group-open:text-blue-600">
                        {item.question}
                      </summary>
                      <p className="text-sm text-navy/70 mt-2">{item.answer}</p>
                    </details>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 'result' && recommendation && (
            <div className="space-y-6">
              <div className="bg-green-50 border border-green-200 rounded-lg p-6 text-center">
                <div className="flex justify-center mb-4">
                  <div className="w-12 h-12 bg-green-500 rounded-full flex items-center justify-center">
                    <Check className="text-white" size={28} />
                  </div>
                </div>
                <p className="text-sm text-navy/70 mb-1">{t(chart.title)}</p>
                <h3 className="text-2xl font-bold text-navy mb-2">
                  {t('Size')} {recommendation.size}
                </h3>
                <p className="text-base text-navy/80">{recommendation.reason}</p>
              </div>

              <div className="space-y-4">
                <h3 className="text-lg font-semibold text-navy">{t('What This Means')}</h3>
                <div className="space-y-2 text-sm text-navy/80">
                  {chartId === 'cardigan' ? (
                    <p>
                      ✓{' '}
                      {t(
                        'The rib cardigan has a relaxed cut. Size down if you prefer a closer fit.',
                      )}
                    </p>
                  ) : (
                    <p>
                      ✓{' '}
                      {t(
                        'The honey denim pants are an extra wide leg, so pick the size that fits your waist.',
                      )}
                    </p>
                  )}
                  {recommendation.aboveRange && (
                    <p>
                      ✓ {t('Need help with sizing? Contact us before ordering and we will help.')}
                    </p>
                  )}
                </div>
                <SizeChartTable variant="tool" chart={chart} />
              </div>

              {productMaterial && materialFitGuides[productMaterial.toLowerCase()] && (
                <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                  <h4 className="font-semibold text-navy mb-2">{t('Material Care Tips')}</h4>
                  <p className="text-sm text-navy/80">
                    {materialFitGuides[productMaterial.toLowerCase()]?.careNotes}
                  </p>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={resetForm}
                  className="flex-1 px-4 py-3 border border-navy rounded font-semibold text-navy hover:bg-navy/10 transition-colors"
                >
                  {t('Try Again')}
                </button>
                <button
                  onClick={onClose}
                  className="flex-1 px-4 py-3 bg-navy rounded font-semibold text-white hover:bg-navy-2 transition-colors"
                >
                  {t('Shop Now')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
