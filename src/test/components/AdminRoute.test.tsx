import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AdminRoute from '../../components/auth/AdminRoute';

/**
 * The admin check answers a moment after the session loads. Until then
 * isAdmin is false for admins too, and the route showed "Access Denied" on
 * every page load of the dashboard. Access itself is enforced by RLS and the
 * Edge Functions; this gate only decides what the browser shows.
 */

const authState = vi.hoisted(() => ({
  user: null as unknown,
  isAdmin: false,
  loading: false,
  adminLoading: false,
}));

vi.mock('../../context/AuthContext', () => ({ useAuth: () => authState }));

function renderAdmin() {
  return render(
    <MemoryRouter initialEntries={['/admin']}>
      <Routes>
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <p>Dashboard</p>
            </AdminRoute>
          }
        />
        <Route path="/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AdminRoute', () => {
  beforeEach(() => {
    Object.assign(authState, { user: null, isAdmin: false, loading: false, adminLoading: false });
  });

  afterEach(cleanup);

  it('waits for the admin check instead of showing "Access Denied" to an admin', () => {
    Object.assign(authState, { user: { id: 'admin-1' }, adminLoading: true });
    renderAdmin();

    expect(screen.queryByTestId('admin-access-denied')).not.toBeInTheDocument();
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it('shows the dashboard once the check confirms an admin', () => {
    Object.assign(authState, { user: { id: 'admin-1' }, isAdmin: true });
    renderAdmin();

    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });

  it('denies a signed-in shopper once the check answers', () => {
    Object.assign(authState, { user: { id: 'shopper-1' } });
    renderAdmin();

    expect(screen.getByTestId('admin-access-denied')).toBeInTheDocument();
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
  });

  it('sends a signed-out visitor to sign in', () => {
    renderAdmin();

    expect(screen.getByText('Login page')).toBeInTheDocument();
  });
});
