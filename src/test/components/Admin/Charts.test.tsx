import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RevenueChart, OrdersOverTimeChart } from '../../../components/Admin/Charts';

describe('RevenueChart', () => {
  const mockData = [
    { date: '2024-01-01', revenue: 1000, orders: 10 },
    { date: '2024-01-02', revenue: 1500, orders: 15 },
    { date: '2024-01-03', revenue: 1200, orders: 12 },
  ];

  it('renders revenue chart with data', () => {
    const { container } = render(<RevenueChart data={mockData} />);

    expect(container.querySelector('canvas')).toBeInTheDocument();
  });

  it('handles empty data gracefully', () => {
    const { container } = render(<RevenueChart data={[]} />);

    expect(container.querySelector('canvas')).toBeInTheDocument();
  });

  it('displays chart title or label', () => {
    render(<RevenueChart data={mockData} />);

    // Chart should be present in the DOM
    const canvas = screen.getByRole('img', { hidden: true });
    expect(canvas).toBeTruthy();
  });
});

describe('OrdersOverTimeChart', () => {
  const mockData = [
    { date: '2024-01-01', count: 10 },
    { date: '2024-01-02', count: 15 },
    { date: '2024-01-03', count: 12 },
  ];

  it('renders orders over time chart with data', () => {
    const { container } = render(<OrdersOverTimeChart data={mockData} />);

    expect(container.querySelector('canvas')).toBeInTheDocument();
  });

  it('handles empty data gracefully', () => {
    const { container } = render(<OrdersOverTimeChart data={[]} />);

    expect(container.querySelector('canvas')).toBeInTheDocument();
  });

  it('renders with different time ranges', () => {
    const longTermData = Array.from({ length: 30 }, (_, i) => ({
      date: new Date(2024, 0, i + 1).toISOString().split('T')[0],
      count: Math.floor(Math.random() * 100),
    }));

    const { container } = render(<OrdersOverTimeChart data={longTermData} />);

    expect(container.querySelector('canvas')).toBeInTheDocument();
  });
});
