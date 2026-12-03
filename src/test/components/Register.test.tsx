import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Register from '../../pages/Auth/Register';

/**
 * After sign-up the page always said "Check your email", even when Supabase
 * had signed the shopper in already ("Confirm email" off), so they waited for
 * an email that never came.
 */

const signUp = vi.hoisted(() => vi.fn());
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ signUp }) }));
vi.mock('../../hooks/useSEO', () => ({ useSEO: () => {} }));

function renderRegister() {
  return render(
    <MemoryRouter initialEntries={['/register']}>
      <Routes>
        <Route path="/register" element={<Register />} />
        <Route path="/account" element={<p>Account page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fillAndSubmit(password = 'Abcdefg1-') {
  const user = userEvent.setup();
  const { container } = renderRegister();
  await user.type(screen.getByTestId('register-firstName-input'), 'Nour');
  await user.type(screen.getByTestId('register-lastName-input'), 'Hassan');
  await user.type(screen.getByTestId('register-email-input'), 'new@example.test');
  await user.type(screen.getByTestId('register-password-input'), password);
  await user.type(screen.getByTestId('register-confirm-password-input'), password);
  const dob = container.querySelector<HTMLInputElement>('input[type="date"]')!;
  await user.type(dob, '2000-01-01');
  await user.selectOptions(container.querySelector('select')!, 'female');
  await user.click(screen.getByTestId('register-button'));
}

describe('Register page after sign-up', () => {
  beforeEach(() => {
    signUp.mockReset();
  });

  afterEach(cleanup);

  it('asks the shopper to confirm their email when Supabase sends a link', async () => {
    signUp.mockResolvedValue({ error: null, needsEmailConfirmation: true });
    await fillAndSubmit();

    expect(await screen.findByText('Check Your Email')).toBeInTheDocument();
  });

  it('opens the account when Supabase signed the shopper in straight away', async () => {
    signUp.mockResolvedValue({ error: null, needsEmailConfirmation: false });
    await fillAndSubmit();

    expect(await screen.findByText('Account page')).toBeInTheDocument();
    expect(screen.queryByText('Check Your Email')).not.toBeInTheDocument();
  });

  it('accepts a dash as the symbol, as the strength meter does', async () => {
    signUp.mockResolvedValue({ error: null, needsEmailConfirmation: true });
    await fillAndSubmit('Abcdefg1-');

    expect(signUp).toHaveBeenCalledTimes(1);
  });

  it('refuses a password without a symbol before calling Supabase', async () => {
    await fillAndSubmit('Abcdefgh1');

    expect(
      await screen.findByText('Password must contain at least one special character.'),
    ).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });
});
