import { useState } from 'react';
import { ChevronRight, HelpCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import SizeGuideTool from '../components/product/SizeGuideTool';
import SizeChartTable from '../components/product/SizeChartTable';
import { materialFitGuides, faqItems, sizeCharts } from '../data/sizingData';
import { useSEO } from '../lib/seo';
import Button from '../components/ui/Button';
import { useI18n } from '../lib/i18n';

export default function SizeGuide() {
  const { t } = useI18n();
  const [toolOpen, setToolOpen] = useState(false);

  useSEO({
    title: 'Size Guide | NERVE',
    description:
      'NERVE size charts for the rib cardigan (S, M, L) and honey denim pants (30 to 38), with model sizes and a size calculator.',
  });

  // The app body is `bg-navy text-paper`, so every white surface has to
  // re-state its foreground — otherwise inherited text renders white on white.
  return (
    <div className="min-h-screen bg-white text-navy">
      <div className="max-w-4xl mx-auto px-4 md:px-8 py-12">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 text-sm mb-8">
          <Link to="/" className="text-navy/60 hover:text-navy transition-colors">
            {t('Home')}
          </Link>
          <ChevronRight size={16} className="text-navy/60" />
          <span className="text-navy font-semibold">{t('Size Guide')}</span>
        </nav>

        <div className="mb-12">
          <h1 className="text-3xl md:text-4xl font-bold text-navy mb-2">{t('Size Guide')}</h1>
          <p className="text-navy/70">
            {t('Find your perfect fit with our comprehensive size charts and measurement guide')}
          </p>
        </div>

        {/* CTA Button */}
        <div className="mb-12">
          <Button onClick={() => setToolOpen(true)} className="w-full md:w-auto">
            {t('Use Size Calculator')}
          </Button>
        </div>

        {/* Size charts, one per product */}
        {Object.values(sizeCharts).map(chart => (
          <section
            key={chart.id}
            className="mb-12"
            aria-labelledby={`size-guide-chart-${chart.id}`}
          >
            <h2 id={`size-guide-chart-${chart.id}`} className="text-2xl font-bold text-navy mb-2">
              {t(chart.title)}
            </h2>
            <p className="text-navy/70 text-sm mb-6">
              {t('Garment measurements in centimeters, taken flat.')}
            </p>
            <SizeChartTable variant="page" chart={chart} />
            <div className="mt-6 bg-mist rounded-lg p-6">
              <h3 className="text-lg font-semibold text-navy mb-3">{t('How we measure')}</h3>
              <dl className="space-y-2 text-sm">
                {chart.columns.map(col => (
                  <div key={col.key}>
                    <dt className="inline font-semibold text-navy">{t(col.label)}: </dt>
                    <dd className="inline text-navy/80">{t(chart.columnNotes[col.key])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>
        ))}

        {/* How to Measure yourself */}
        <section className="mb-12 bg-blue-50 border border-blue-200 rounded-lg p-6 md:p-8">
          <h2 className="text-2xl font-bold text-navy mb-6">{t('How to Measure Yourself')}</h2>
          <div className="space-y-6">
            <div className="flex gap-4">
              <div className="text-4xl font-bold text-blue-600 flex-shrink-0 w-12">1</div>
              <div>
                <h3 className="text-lg font-semibold text-navy mb-2">{t('Chest (cardigan)')}</h3>
                <p className="text-navy/80">
                  {t(
                    'Measure around the fullest part of your chest over a thin top. Keep the tape level and snug but not tight.',
                  )}
                </p>
              </div>
            </div>

            <div className="flex gap-4">
              <div className="text-4xl font-bold text-blue-600 flex-shrink-0 w-12">2</div>
              <div>
                <h3 className="text-lg font-semibold text-navy mb-2">{t('Waist (pants)')}</h3>
                <p className="text-navy/80">
                  {t(
                    'Measure around your natural waist, where the waistband of your jeans sits. Don’t pull the tape too tight.',
                  )}
                </p>
              </div>
            </div>

            <div className="flex gap-4">
              <div className="text-4xl font-bold text-blue-600 flex-shrink-0 w-12">3</div>
              <div>
                <h3 className="text-lg font-semibold text-navy mb-2">{t('Hip (pants)')}</h3>
                <p className="text-navy/80">
                  {t(
                    'Stand with your feet together and measure around the fullest part of your hips.',
                  )}
                </p>
              </div>
            </div>

            <p className="text-sm text-navy/70">
              {t(
                'Tip: lay a cardigan or pair of jeans you love flat and measure it the same way as our charts, then pick the closest size.',
              )}
            </p>
          </div>
        </section>

        {/* Material Information */}
        <section className="mb-12">
          <h2 className="text-2xl font-bold text-navy mb-6">{t('Material Information')}</h2>
          <div className="grid grid-cols-1 gap-4">
            {Object.entries(materialFitGuides).map(([key, guide]) => (
              <div
                key={key}
                className="border border-navy/10 rounded-lg p-4 hover:bg-mist/50 transition-colors"
              >
                <h3 className="text-lg font-semibold text-navy mb-2">{guide.material}</h3>
                <p className="text-navy/80 text-sm mb-2">{guide.description}</p>
                <p className="text-navy/70 text-xs italic">{guide.careNotes}</p>
              </div>
            ))}
          </div>
        </section>

        {/* FAQ */}
        <section className="mb-12">
          <h2 className="text-2xl font-bold text-navy mb-6">{t('Frequently Asked Questions')}</h2>
          <div className="space-y-3">
            {faqItems.map((item, i) => (
              <details
                key={i}
                className="border border-navy/10 rounded-lg p-4 cursor-pointer group"
              >
                <summary className="flex items-center gap-2 font-semibold text-navy group-open:text-blue-600 hover:text-blue-600 transition-colors">
                  <HelpCircle size={18} />
                  {item.question}
                </summary>
                <p className="text-navy/80 mt-3 ms-7 text-sm leading-relaxed">{item.answer}</p>
              </details>
            ))}
          </div>
        </section>

        {/* Additional CTA */}
        <section className="bg-navy text-white rounded-lg p-8 text-center">
          <h2 className="text-2xl font-bold mb-2">{t('Ready to find your perfect fit?')}</h2>
          <p className="text-white/80 mb-6">
            {t('Use our interactive size calculator to get personalized recommendations')}
          </p>
          <Button
            onClick={() => setToolOpen(true)}
            variant="outline"
            className="text-white border-white hover:bg-white hover:text-navy"
          >
            {t('Calculate My Size')}
          </Button>
        </section>
      </div>

      {/* Size Guide Tool Modal */}
      <SizeGuideTool isOpen={toolOpen} onClose={() => setToolOpen(false)} />
    </div>
  );
}
