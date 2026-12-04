import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: rpcMock }, isSupabaseConfigured: true }));

import { AdminAccessProvider, Can, PERMISSIONS, useAccess } from '../../admin/lib/access';
import { NAV } from '../../admin/nav';

function Probe() {
  const { access, loading, can } = useAccess();
  if (loading) return <p>loading</p>;
  if (!access) return <p>no access</p>;
  return (
    <div>
      <p data-testid="role">{access.role}</p>
      <p data-testid="legacy">{String(access.legacy)}</p>
      <p data-testid="orders">{String(can('orders.view'))}</p>
      <p data-testid="finance">{String(can('finance.view'))}</p>
      <Can permission="team.manage" fallback={<p>no team</p>}>
        <p>team</p>
      </Can>
    </div>
  );
}

const renderProbe = () =>
  render(
    <AdminAccessProvider userId="u1" email="admin@example.com">
      <Probe />
    </AdminAccessProvider>,
  );

describe('AdminAccessProvider', () => {
  beforeEach(() => rpcMock.mockReset());

  it('grants exactly the permissions the database returns', async () => {
    rpcMock.mockResolvedValue({
      data: {
        user_id: 'u1',
        email: 'a@x',
        display_name: null,
        role: 'support_agent',
        role_name: 'Support',
        permissions: ['orders.view', 'support.view'],
      },
      error: null,
    });
    renderProbe();
    await waitFor(() => expect(screen.getByTestId('role')).toHaveTextContent('support_agent'));
    expect(rpcMock).toHaveBeenCalledWith('admin_my_access', {});
    expect(screen.getByTestId('orders')).toHaveTextContent('true');
    expect(screen.getByTestId('finance')).toHaveTextContent('false');
    expect(screen.getByText('no team')).toBeInTheDocument();
  });

  it('treats a non-member as having no access', async () => {
    rpcMock.mockResolvedValue({ data: null, error: null });
    renderProbe();
    await waitFor(() => expect(screen.getByText('no access')).toBeInTheDocument());
  });

  it('falls back to the pre-roles behaviour only when the migration is missing', async () => {
    rpcMock.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    renderProbe();
    await waitFor(() => expect(screen.getByTestId('legacy')).toHaveTextContent('true'));
    expect(screen.getByText('team')).toBeInTheDocument();
  });

  it('does not grant access on other errors', async () => {
    rpcMock.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'permission denied' },
    });
    renderProbe();
    await waitFor(() => expect(screen.getByText('no access')).toBeInTheDocument());
  });
});

describe('admin navigation', () => {
  const routes = readFileSync(resolve(__dirname, '../../admin/AdminApp.tsx'), 'utf8');

  it('every sidebar link has a route (no dead links)', () => {
    for (const item of NAV.flatMap(g => g.items)) {
      const path = item.to.replace(/^\/admin\/?/, '').split('?')[0];
      if (path === '') expect(routes).toContain('<Route index');
      else expect(routes).toContain(`path="${path}"`);
    }
  });

  it('only uses known permission keys', () => {
    for (const item of NAV.flatMap(g => g.items)) {
      for (const p of item.any) expect(PERMISSIONS).toContain(p);
    }
  });
});
