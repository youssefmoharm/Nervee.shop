import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PolicyNotes from '../../components/product/PolicyNotes';
import { getDeliveryEstimateLabel } from '../../lib/checkout';

afterEach(cleanup);

describe('PolicyNotes', () => {
  it('states 4–7 day delivery and a free 7-day size exchange', () => {
    render(
      <MemoryRouter>
        <PolicyNotes withPolicyLink />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('policy-delivery')).toHaveTextContent(
      'Your order will be delivered within 4–7 days.',
    );
    const exchange = screen.getByTestId('policy-exchange');
    expect(exchange).toHaveTextContent('Free size exchange');
    expect(exchange).toHaveTextContent(
      'Enjoy free size exchanges within 7 days of receiving your order.',
    );
    expect(exchange).not.toHaveTextContent(/refund/i);
    expect(screen.getByRole('link', { name: 'Exchange policy' })).toHaveAttribute(
      'href',
      '/returns',
    );
  });

  it('matches the standard window used at checkout', () => {
    expect(getDeliveryEstimateLabel('standard', 500)).toContain('4–7 days');
  });
});
