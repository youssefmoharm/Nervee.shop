import { formatEGP } from '../../../lib/format';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  Cell,
  PieChart,
  Pie,
} from 'recharts';

interface RevenueData {
  label: string;
  revenue: number;
}

interface ChartData {
  label: string;
  value: number;
}

export function RevenueChart({ revenue, trend }: { revenue: number; trend: number }) {
  const data: RevenueData[] = [
    { label: 'Mon', revenue: revenue * 0.12 },
    { label: 'Tue', revenue: revenue * 0.14 },
    { label: 'Wed', revenue: revenue * 0.11 },
    { label: 'Thu', revenue: revenue * 0.15 },
    { label: 'Fri', revenue: revenue * 0.18 },
    { label: 'Sat', revenue: revenue * 0.2 },
    { label: 'Sun', revenue: revenue * 0.1 },
  ];

  const color = trend >= 0 ? '#10B981' : '#EF4444';

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
          <XAxis dataKey="label" stroke="#6B7280" fontSize={12} />
          <YAxis stroke="#6B7280" fontSize={12} tickFormatter={value => formatEGP(Number(value))} />
          <Tooltip
            formatter={value => formatEGP(Number(value))}
            contentStyle={{
              backgroundColor: '#fff',
              border: '1px solid #E5E7EB',
              borderRadius: '8px',
            }}
          />
          <Bar dataKey="revenue" fill={color} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SalesChart({ data }: { data: ChartData[] }) {
  const COLORS = ['#3B82F6', '#8B5CF6', '#EC4899', '#10B981', '#EF4444'];

  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            cx="50%"
            cy="50%"
            innerRadius={60}
            outerRadius={80}
            paddingAngle={5}
            dataKey="value"
          >
            {data.map((_entry: ChartData, index: number) => {
              return <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />;
            })}
          </Pie>
          <Tooltip />
          <Legend verticalAlign="bottom" height={36} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
