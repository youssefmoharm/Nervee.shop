import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { passwordRequirementError } from '../../lib/passwordValidation';
import { useSEO } from '../../hooks/useSEO';
import { useI18n } from '../../lib/i18n';

/**
 * Supabase sends the shopper back with `error_code=otp_expired` (or another
 * code) when a reset link is expired or already used. Only the code is read:
 * the description is free text anyone could put in a link.
 */
function resetLinkExpired(): boolean {
  const params = new URLSearchParams(
    `${window.location.hash.replace(/^#/, '')}&${window.location.search.replace(/^\?/, '')}`,
  );
  return params.get('error_code') === 'otp_expired';
}

export default function ResetPassword() {
  const { t } = useI18n();
  const { updatePassword, session, loading: sessionLoading } = useAuth();
  const [linkExpired] = useState(resetLinkExpired);
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useSEO({
    title: 'Set New Password — NERVE',
    description: 'Choose a new password for your NERVE account.',
    robots: 'noindex, nofollow',
  });

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    // A reset used to accept any 8 characters, weaker than sign-up allows.
    const passwordError = passwordRequirementError(password);
    if (passwordError) {
      setError(t(passwordError));
      return;
    }
    if (password !== confirm) {
      setError(t('Passwords do not match.'));
      return;
    }
    setLoading(true);
    const { error } = await updatePassword(password);
    setLoading(false);
    if (error) {
      setError(error);
      return;
    }
    navigate('/account');
  };

  if (sessionLoading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="nv-checker w-10 h-10 animate-pulse" />
      </div>
    );
  }

  // The reset link signs the shopper in for the reset. Without that session
  // the update can only fail ("Auth session missing"), so say what happened.
  if (!session) {
    return (
      <div
        className="bg-white text-navy min-h-screen pt-32 pb-24 px-5 md:px-8"
        data-testid="reset-link-invalid"
      >
        <div className="mx-auto max-w-md">
          <h1 className="nv-heading text-5xl mb-2">{t('Reset Link Not Valid')}</h1>
          <p className="text-navy/60 mb-8">
            {linkExpired
              ? t('This password reset link has expired or was already used.')
              : t('Open the reset link from your latest email to choose a new password.')}
          </p>
          <Link
            to="/forgot-password"
            className="inline-block bg-navy text-white nv-eyebrow px-6 py-4 hover:bg-navy-2 transition-colors"
          >
            {t('Send a New Link')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white text-navy min-h-screen pt-32 pb-24 px-5 md:px-8">
      <div className="mx-auto max-w-md">
        <h1 className="nv-heading text-5xl mb-2">{t('Set New Password')}</h1>
        <p className="text-navy/60 mb-8">
          {t("You've followed the reset link from your email — choose a new password below.")}
        </p>

        <form onSubmit={onSubmit} className="space-y-5">
          <label className="block">
            <span className="text-xs font-medium text-navy/60 mb-1.5 block">
              {t('New Password')}
            </span>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full border border-navy/20 px-4 py-3 text-sm focus:outline-none focus:border-navy transition-colors"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-navy/60 mb-1.5 block">
              {t('Confirm Password')}
            </span>
            <input
              type="password"
              required
              minLength={8}
              value={confirm}
              onChange={e => setConfirm(e.target.value)}
              className="w-full border border-navy/20 px-4 py-3 text-sm focus:outline-none focus:border-navy transition-colors"
            />
          </label>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full bg-navy text-white nv-eyebrow py-4 hover:bg-navy-2 transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : t('Update Password')}
          </button>
        </form>
      </div>
    </div>
  );
}
