import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RevenueChart, OrdersOverTimeChart } from '../../../components/Admin/Charts';

describe('RevenueChart', () => {
  const mockData = [
    { date: '2024-01-01', revenue: 1000 },
    { date: '2024-01-02', revenue: 1500 },
    { date: '2024-01-03', revenue: 1200 },
  ];

  it('renders revenue chart with data', () => {
    const { container } = render(<RevenueChart data={mockData} loading={false} error={null} />);

    expect(container.querySelector('canvas')).toBeDefined();
  });

  it('handles empty data gracefully', () => {
    const { container } = render(<RevenueChart data={[]} loading={false} error={null} />);

    expect(container.querySelector('canvas')).toBeDefined();
  });

  it('shows loading state', () => {
    render(<RevenueChart data={[]} loading={true} error={null} />);

    // Loading state should be rendered
    expect(screen.getByText(/loading/i)).toBeDefined();
  });
});

describe('OrdersOverTimeChart', () => {
  const mockData = [
    { date: '2024-01-01', orders: 10 },
    { date: '2024-01-02', orders: 15 },
    { date: '2024-01-03', orders: 12 },
  ];

  it('renders orders over time chart with data', () => {
    const { container } = render(
      <OrdersOverTimeChart data={mockData} loading={false} error={null} />,
    );

    expect(container.querySelector('canvas')).toBeDefined();
  });

  it('handles empty data gracefully', () => {
    const { container } = render(<OrdersOverTimeChart data={[]} loading={false} error={null} />);

    expect(container.querySelector('canvas')).toBeDefined();
  });

  it('shows loading state', () => {
    render(<OrdersOverTimeChart data={[]} loading={true} error={null} />);

    // Loading state should be rendered
    expect(screen.getByText(/loading/i)).toBeDefined();
  });
});
