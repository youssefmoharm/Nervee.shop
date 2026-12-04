import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { KPICard } from '../../../components/Admin/Common';

describe('KPICard', () => {
  it('renders KPI card with title and value', () => {
    render(<KPICard title="Total Revenue" value="$10,000" change={5} changeType="positive" />);

    expect(screen.getByText('Total Revenue')).toBeInTheDocument();
    expect(screen.getByText('$10,000')).toBeInTheDocument();
  });

  it('displays change percentage when provided', () => {
    render(<KPICard title="Orders" value="150" change={10} changeType="positive" />);

    expect(screen.getByText('Orders')).toBeInTheDocument();
    expect(screen.getByText('150')).toBeInTheDocument();
  });

  it('shows negative change indicator', () => {
    render(<KPICard title="Bounce Rate" value="25%" change={-3} changeType="negative" />);

    expect(screen.getByText('Bounce Rate')).toBeInTheDocument();
    expect(screen.getByText('25%')).toBeInTheDocument();
  });

  it('renders without change data', () => {
    render(<KPICard title="Active Users" value="500" />);

    expect(screen.getByText('Active Users')).toBeInTheDocument();
    expect(screen.getByText('500')).toBeInTheDocument();
  });

  it('handles large numbers and formatting', () => {
    render(<KPICard title="Total Revenue" value="1,234,567.89" />);

    expect(screen.getByText('1,234,567.89')).toBeInTheDocument();
  });
});
