import { useState, useEffect, useMemo } from 'react';
import { supabase } from '../../../lib/supabase';
import AdminLayout from '../AdminLayout';
import { formatEGP, formatNumber } from '../../../lib/format';
import { RevenueChart, SalesChart } from './Charts';
import { useI18n } from '../../../lib/i18n';

interface KPIData {
  label: string;
  value: string | number;
  trend?: number;
  trendLabel?: string;
  icon: React.ReactNode;
  color: 'navy' | 'green' | 'red' | 'yellow' | 'blue';
  loading?: boolean;
}

interface OrderData {
  id: string;
  order_number: string;
  email: string;
  first_name: string;
  last_name: string;
  total: number;
  status: string;
  payment_status: string;
  created_at: string;
}

interface TopProduct {
  product_id: string;
  product_name?: string;
  units_sold: number;
  revenue: number;
  orders_count: number;
  return_count: number;
}

export default function Dashboard() {
  const { t } = useI18n();
  const [dateRange, setDateRange] = useState<'7d' | '30d' | '90d' | '1y'>('30d');
  const [revenueData, setRevenueData] = useState<Record<string, unknown> | null>(null);
  const [topProducts, setTopProducts] = useState<TopProduct[]>([]);
  const [recentOrders, setRecentOrders] = useState<OrderData[]>([]);
  const [loadingRevenue, setLoadingRevenue] = useState(true);
  const [loadingTopProducts, setLoadingTopProducts] = useState(true);
  const [loadingOrders, setLoadingOrders] = useState(true);

  // Helper to calculate date range
  const getDates = () => {
    const end = new Date();
    const start = new Date();
    switch (dateRange) {
      case '7d':
        start.setDate(start.getDate() - 7);
        break;
      case '30d':
        start.setDate(start.getDate() - 30);
        break;
      case '90d':
        start.setDate(start.getDate() - 90);
        break;
      case '1y':
        start.setFullYear(start.getFullYear() - 1);
        break;
    }
    return { start, end };
  };

  // Fetch KPI Data
  const fetchRevenueData = async () => {
    setLoadingRevenue(true);
    try {
      const { start, end } = getDates();
      const { data } = await supabase.rpc('get_dashboard_overview', {
        p_previous_period_start: new Date(
          start.getTime() - (end.getTime() - start.getTime()),
        ).toISOString(),
        p_previous_period_end: start.toISOString(),
        p_current_period_start: start.toISOString(),
        p_current_period_end: end.toISOString(),
      });
      setRevenueData(data);
    } catch (error) {
      console.error('Failed to fetch revenue data:', error);
    } finally {
      setLoadingRevenue(false);
    }
  };

  // Fetch top products
  const fetchTopProducts = async () => {
    setLoadingTopProducts(true);
    try {
      const { data } = await supabase.rpc('get_best_sellers', { p_limit: 5 });
      setTopProducts(Array.isArray(data) ? data : []);
    } catch (error) {
      console.error('Failed to fetch top products:', error);
    } finally {
      setLoadingTopProducts(false);
    }
  };

  // Fetch recent orders
  const fetchRecentOrders = async () => {
    setLoadingOrders(true);
    try {
      const { data, error } = await supabase
        .from('orders')
        .select(
          'id, order_number, email, first_name, last_name, total, status, payment_status, created_at',
        )
        .order('created_at', { ascending: false })
        .limit(10);

      if (error) throw error;
      setRecentOrders(data as OrderData[]);
    } catch (error) {
      console.error('Failed to fetch recent orders:', error);
    } finally {
      setLoadingOrders(false);
    }
  };

  useEffect(() => {
    fetchRevenueData();
    fetchTopProducts();
    fetchRecentOrders();
  }, [dateRange]);

  // Calculate KPIs
  const kpis: KPIData[] = useMemo(() => {
    if (!revenueData) return [];

    const currentRevenue = Number(revenueData.current_revenue) || 0;
    const previousRevenue = Number(revenueData.previous_revenue) || 0;
    const revenueTrend =
      previousRevenue > 0 ? ((currentRevenue - previousRevenue) / previousRevenue) * 100 : 0;

    const currentOrders = Number(revenueData.current_orders) || 0;
    const previousOrders = Number(revenueData.previous_orders) || 0;
    const ordersTrend =
      previousOrders > 0 ? ((currentOrders - previousOrders) / previousOrders) * 100 : 0;

    const totalRefunds = Number(revenueData.total_refunds) || 0;
    const refundRate = currentRevenue > 0 ? (totalRefunds / currentRevenue) * 100 : 0;

    return [
      {
        label: t('Total Revenue'),
        value: formatEGP(currentRevenue),
        trend: revenueTrend,
        trendLabel: t('vs previous period'),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        ),
        color: 'navy',
      },
      {
        label: t('Total Orders'),
        value: formatNumber(currentOrders),
        trend: ordersTrend,
        trendLabel: t('vs previous period'),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
            />
          </svg>
        ),
        color: 'green',
      },
      {
        label: t('Avg Order Value'),
        value: formatEGP(Number(revenueData.average_order_value) || 0),
        trend: revenueTrend,
        trendLabel: t('vs previous period'),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
            />
          </svg>
        ),
        color: 'blue',
      },
      {
        label: t('Total Refunds'),
        value: formatEGP(totalRefunds),
        trend: refundRate,
        trendLabel: t('of revenue'),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M13 10V3L4 14h7v7l9-11h-7z"
            />
          </svg>
        ),
        color: 'red',
      },
      {
        label: t('New Customers'),
        value: formatNumber(Number(revenueData.new_customers) || 0),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
            />
          </svg>
        ),
        color: 'navy',
      },
      {
        label: t('Low Stock Items'),
        value: formatNumber(Number(revenueData.low_stock_products) || 0),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
        ),
        color: 'yellow',
      },
      {
        label: t('Pending Returns'),
        value: formatNumber(Number(revenueData.pending_returns) || 0),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
            />
          </svg>
        ),
        color: 'red',
      },
      {
        label: t('Total Customers'),
        value: formatNumber(Number(revenueData.total_customers) || 0),
        icon: (
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"
            />
          </svg>
        ),
        color: 'blue',
      },
    ];
  }, [revenueData, t]);

  return (
    <AdminLayout>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="nv-heading text-4xl">{t('Dashboard')}</h1>
            <p className="text-navy/60 mt-1">
              {t('Welcome back! Here is what is happening today.')}
            </p>
          </div>

          {/* Date Range Selector */}
          <div className="flex bg-mist p-1 rounded-lg">
            {(['7d', '30d', '90d', '1y'] as const).map(range => (
              <button
                key={range}
                onClick={() => setDateRange(range)}
                className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                  dateRange === range
                    ? 'bg-navy text-white'
                    : 'text-navy/70 hover:text-navy hover:bg-white'
                }`}
              >
                {range === '7d'
                  ? t('7 Days')
                  : range === '30d'
                  ? t('30 Days')
                  : range === '90d'
                  ? t('90 Days')
                  : t('1 Year')}
              </button>
            ))}
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {kpis.map((kpi, index) => (
            <KPICard key={index} kpi={kpi} loading={loadingRevenue} />
          ))}
        </div>

        {/* Charts Section */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="bg-white p-6 rounded-xl border border-navy/10 shadow-sm">
            <h3 className="nv-heading text-xl mb-6">{t('Revenue Over Time')}</h3>
            {loadingRevenue ? (
              <div className="h-64 flex items-center justify-center">
                <div className="animate-spin text-navy/60">
                  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24">
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                </div>
              </div>
            ) : revenueData && (Number(revenueData.current_revenue) || 0) > 0 ? (
              <RevenueChart
                revenue={Number(revenueData.current_revenue) || 0}
                trend={kpis[0].trend || 0}
              />
            ) : (
              <EmptyState message={t('No revenue data available yet')} />
            )}
          </div>

          <div className="bg-white p-6 rounded-xl border border-navy/10 shadow-sm">
            <h3 className="nv-heading text-xl mb-6">{t('Order Status Distribution')}</h3>
            {revenueData ? (
              <SalesChart
                data={[
                  { label: t('Placed'), value: Number(revenueData.pending_orders) || 0 },
                  { label: t('Processing'), value: Number(revenueData.processing_orders) || 0 },
                  { label: t('Shipped'), value: Number(revenueData.shipped_orders) || 0 },
                  { label: t('Delivered'), value: Number(revenueData.delivered_orders) || 0 },
                  { label: t('Cancelled'), value: Number(revenueData.cancelled_orders) || 0 },
                ]}
              />
            ) : (
              <EmptyState message={t('No order data available yet')} />
            )}
          </div>
        </div>

        {/* Top Products Table */}
        <div className="bg-white rounded-xl border border-navy/10 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-navy/10">
            <h3 className="nv-heading text-xl">{t('Top Selling Products')}</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-mist/50 text-left">
                <tr>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Rank')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Product')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Units Sold')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Revenue')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Orders')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Returns')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy/10">
                {loadingTopProducts ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center">
                      <div className="animate-spin text-navy/60 mx-auto w-8 h-8">
                        <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24">
                          <circle
                            className="opacity-25"
                            cx="12"
                            cy="12"
                            r="10"
                            stroke="currentColor"
                            strokeWidth="4"
                          ></circle>
                          <path
                            className="opacity-75"
                            fill="currentColor"
                            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                          ></path>
                        </svg>
                      </div>
                    </td>
                  </tr>
                ) : topProducts.length > 0 ? (
                  topProducts.map((product, index) => (
                    <tr
                      key={`${product.product_id}-${index}`}
                      className="hover:bg-mist/30 transition-colors"
                    >
                      <td className="px-6 py-4 font-bold">{index + 1}</td>
                      <td className="px-6 py-4">
                        <div className="font-medium text-navy">
                          {product.product_name || product.product_id}
                        </div>
                      </td>
                      <td className="px-6 py-4">{formatNumber(product.units_sold || 0)}</td>
                      <td className="px-6 py-4 font-medium text-navy">
                        {formatEGP(product.revenue || 0)}
                      </td>
                      <td className="px-6 py-4">{formatNumber(product.orders_count || 0)}</td>
                      <td className="px-6 py-4">{formatNumber(product.return_count || 0)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6} className="px-6 py-8 text-center text-navy/60">
                      {t('No products sold yet')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent Orders */}
        <div className="bg-white rounded-xl border border-navy/10 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-navy/10 flex justify-between items-center">
            <h3 className="nv-heading text-xl">{t('Recent Orders')}</h3>
            <a href="/admin/orders" className="text-navy/60 hover:text-navy text-sm">
              {t('View All')}
            </a>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-mist/50 text-left">
                <tr>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Order')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Customer')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Total')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Status')}
                  </th>
                  <th className="px-6 py-4 nv-eyebrow text-[10px] uppercase tracking-wider">
                    {t('Date')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy/10">
                {loadingOrders ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-8 text-center">
                      <div className="animate-spin text-navy/60 mx-auto w-8 h-8">
                        <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24">
                          <circle
                            className="opacity-25"
                            cx="12"
                            cy="12"
                            r="10"
                            stroke="currentColor"
                            strokeWidth="4"
                          ></circle>
                          <path
                            className="opacity-75"
                            fill="currentColor"
                            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                          ></path>
                        </svg>
                      </div>
                    </td>
                  </tr>
                ) : recentOrders.length > 0 ? (
                  recentOrders.map(order => (
                    <tr key={order.id} className="hover:bg-mist/30 transition-colors">
                      <td className="px-6 py-4 font-medium">
                        <div className="text-navy">{order.order_number}</div>
                      </td>
                      <td className="px-6 py-4">
                        <div>
                          {order.first_name} {order.last_name}
                        </div>
                        <div className="text-xs text-navy/60">{order.email}</div>
                      </td>
                      <td className="px-6 py-4 font-medium text-navy">{formatEGP(order.total)}</td>
                      <td className="px-6 py-4">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                            order.status === 'delivered'
                              ? 'bg-green-100 text-green-800'
                              : order.status === 'cancelled'
                              ? 'bg-red-100 text-red-800'
                              : order.status === 'refunded'
                              ? 'bg-yellow-100 text-yellow-800'
                              : 'bg-blue-100 text-blue-800'
                          }`}
                        >
                          {t(order.status.charAt(0).toUpperCase() + order.status.slice(1))}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-navy/60">
                        {new Date(order.created_at).toLocaleDateString()}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="px-6 py-8 text-center text-navy/60">
                      {t('No orders yet')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}

// KPI Card Component
function KPICard({ kpi, loading }: { kpi: KPIData; loading: boolean }) {
  const colorClasses: Record<string, string> = {
    navy: 'bg-navy text-white',
    green: 'bg-green-600 text-white',
    red: 'bg-red-600 text-white',
    yellow: 'bg-yellow-500 text-white',
    blue: 'bg-blue-600 text-white',
  };

  return (
    <div className="bg-white p-6 rounded-xl border border-navy/10 shadow-sm hover:shadow-md transition-shadow">
      <div className="flex justify-between items-start">
        <div>
          <p className="text-xs font-medium text-navy/60 uppercase tracking-wider">{kpi.label}</p>
          {loading ? (
            <div className="h-8 w-24 bg-navy/10 rounded mt-2 animate-pulse"></div>
          ) : (
            <p className="text-2xl font-bold text-navy mt-1">{kpi.value}</p>
          )}
        </div>
        <div className={`p-3 rounded-lg ${colorClasses[kpi.color]}`}>{kpi.icon}</div>
      </div>
      {kpi.trend !== undefined && (
        <div className="mt-3 flex items-center">
          <span
            className={`text-sm font-medium ${kpi.trend > 0 ? 'text-green-600' : 'text-red-600'}`}
          >
            {kpi.trend > 0 ? '↑' : '↓'} {Math.abs(kpi.trend).toFixed(1)}%
          </span>
          <span className="text-xs text-navy/60 ml-1">{kpi.trendLabel}</span>
        </div>
      )}
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="h-64 flex items-center justify-center text-navy/60">
      <div className="text-center">
        <svg
          className="w-12 h-12 mx-auto mb-3 text-navy/30"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
          />
        </svg>
        <p>{message}</p>
      </div>
    </div>
  );
}
