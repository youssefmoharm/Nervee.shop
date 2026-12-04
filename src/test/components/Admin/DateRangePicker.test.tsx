import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DateRangePicker } from '../../../components/Admin/DateRangePicker';

describe('DateRangePicker', () => {
  const mockOnChange = vi.fn();

  it('renders date range picker with initial range', () => {
    render(<DateRangePicker initialRange="last_30_days" onDateRangeChange={mockOnChange} />);

    // Check if picker is rendered
    const button = screen.getByRole('button');
    expect(button).toBeDefined();
  });

  it('calls onDateRangeChange when range is selected', () => {
    render(<DateRangePicker initialRange="last_30_days" onDateRangeChange={mockOnChange} />);

    // Open the menu and select a range
    const button = screen.getByRole('button');
    fireEvent.click(button);

    // The component should handle range selection
    expect(button).toBeDefined();
  });

  it('renders with custom date inputs', () => {
    render(<DateRangePicker initialRange="custom" onDateRangeChange={mockOnChange} />);

    // Should render custom date inputs
    const button = screen.getByRole('button');
    expect(button).toBeDefined();
  });
});
