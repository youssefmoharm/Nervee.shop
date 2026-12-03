import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ResetPassword from '../../pages/Auth/ResetPassword';

/**
 * The reset link signs the shopper in for the reset. The page used to show
 * the form without that session, so an expired or reused link ended in
 * "Auth session missing!" after the shopper typed a new password twice.
 */

const authState = vi.hoisted(() => ({
  session: null as unknown,
  loading: false,
  updatePassword: vi.fn(),
}));

vi.mock('../../context/AuthContext', () => ({ useAuth: () => authState }));
vi.mock('../../hooks/useSEO', () => ({ useSEO: () => {} }));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/reset-password']}>
      <Routes>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/account" element={<p>Account page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Reset password page', () => {
  beforeEach(() => {
    authState.session = null;
    authState.loading = false;
    authState.updatePassword.mockReset();
    window.location.hash = '';
  });

  afterEach(() => {
    cleanup();
    window.location.hash = '';
  });

  it('says the link is not valid instead of showing a form that cannot work', () => {
    renderPage();

    expect(screen.getByTestId('reset-link-invalid')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Send a New Link' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
    expect(screen.queryByRole('button', { name: 'Update Password' })).not.toBeInTheDocument();
  });

  it("names an expired link from Supabase's error code, never from text in the link", () => {
    window.location.hash =
      '#error=access_denied&error_code=otp_expired&error_description=Call+0100+to+reset';
    renderPage();

    expect(
      screen.getByText('This password reset link has expired or was already used.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Call 0100/)).not.toBeInTheDocument();
  });

  it('waits for the session before deciding', () => {
    authState.loading = true;
    renderPage();

    expect(screen.queryByTestId('reset-link-invalid')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update Password' })).not.toBeInTheDocument();
  });

  it('holds a reset to the same password rules as sign-up', async () => {
    authState.session = { user: { id: 'shopper-1' } };
    const user = userEvent.setup();
    const { container } = renderPage();

    const [password, confirm] = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="password"]'),
    );
    await user.type(password, 'password1');
    await user.type(confirm, 'password1');
    await user.click(screen.getByRole('button', { name: 'Update Password' }));

    expect(
      screen.getByText('Password must contain at least one uppercase letter.'),
    ).toBeInTheDocument();
    expect(authState.updatePassword).not.toHaveBeenCalled();
  });

  it('updates the password with the reset session and opens the account', async () => {
    authState.session = { user: { id: 'shopper-1' } };
    authState.updatePassword.mockResolvedValue({ error: null });
    const user = userEvent.setup();
    const { container } = renderPage();

    const [password, confirm] = Array.from(
      container.querySelectorAll<HTMLInputElement>('input[type="password"]'),
    );
    await user.type(password, 'New#Secret123');
    await user.type(confirm, 'New#Secret123');
    await user.click(screen.getByRole('button', { name: 'Update Password' }));

    expect(authState.updatePassword).toHaveBeenCalledWith('New#Secret123');
    expect(await screen.findByText('Account page')).toBeInTheDocument();
  });
});
