import { cardiganSizeChart, formatCm, type ProductSizeChart } from '../../data/sizingData';
import { useI18n } from '../../lib/i18n';

/**
 * Single rendering of a product size chart. Data always comes from
 * `src/data/sizingData.ts` (the one source of truth) — modal, page, and
 * calculator must not re-declare columns or values.
 */
export default function SizeChartTable({
  variant = 'default',
  chart = cardiganSizeChart,
  showModels = true,
  highlightSize,
}: {
  variant?: 'default' | 'page' | 'tool';
  chart?: ProductSizeChart;
  showModels?: boolean;
  /** Row to mark as the shopper's pick. */
  highlightSize?: string | null;
}) {
  const { t } = useI18n();

  const styles = {
    tool: {
      table: 'w-full text-sm border-collapse',
      headRow: 'bg-mist',
      th: 'border border-navy/10 px-3 py-2 text-start',
      row: () => 'hover:bg-mist/50',
      sizeTd: 'border border-navy/10 px-3 py-2 font-semibold',
      td: 'border border-navy/10 px-3 py-2',
    },
    page: {
      table: 'w-full border-collapse',
      headRow: 'bg-navy text-white',
      th: 'border border-navy/20 px-4 py-3 text-start font-semibold',
      row: (i: number) => (i % 2 === 0 ? 'bg-white' : 'bg-mist/50'),
      sizeTd: 'border border-navy/10 px-4 py-3 font-semibold text-navy',
      td: 'border border-navy/10 px-4 py-3 text-navy/80',
    },
    default: {
      table: 'w-full text-sm border-collapse',
      headRow: 'border-b border-navy/20',
      th: 'text-start py-2.5 nv-eyebrow text-[10px]',
      row: () => 'border-b border-navy/10',
      sizeTd: 'py-2.5 font-semibold',
      td: 'py-2.5 text-navy/70',
    },
  }[variant];

  return (
    <div>
      <div className="overflow-x-auto">
        <table className={styles.table} data-testid={`size-chart-${chart.id}`}>
          <caption className="sr-only">
            {t('{title} size chart, garment measurements in centimeters', { title: chart.title })}
          </caption>
          <thead>
            <tr className={styles.headRow}>
              <th scope="col" className={styles.th}>
                {t('Size')}
              </th>
              {chart.columns.map(col => (
                <th key={col.key} scope="col" className={styles.th}>
                  {t(col.label)} (cm)
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {chart.rows.map((row, i) => (
              <tr
                key={row.size}
                className={`${styles.row(i)}${
                  row.size === highlightSize ? ' bg-mist font-semibold' : ''
                }`}
                aria-current={row.size === highlightSize ? 'true' : undefined}
              >
                <th scope="row" className={`${styles.sizeTd} text-start`}>
                  {row.size}
                </th>
                {chart.columns.map(col => (
                  <td key={col.key} className={styles.td}>
                    {formatCm(row.values[col.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {showModels && chart.models.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-navy/70">
          {chart.models.map(m => (
            <li key={`${m.wearing}-${m.heightCm}`}>
              {t('Model {height} cm, {weight} kg, wearing {size}', {
                height: m.heightCm,
                weight: m.weightKg,
                size: m.wearing,
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
