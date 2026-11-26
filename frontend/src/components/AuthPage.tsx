import React, { useEffect, useState } from 'react';
import {
  AuthResponse,
  confirmPasswordReset,
  googleLoginUser,
  loginUser,
  registerUser,
  requestPasswordReset,
} from '../services/authApi';

// Callback contract invoked once authentication or registration succeeds
interface AuthPageProps {
  onSuccess: (auth: AuthResponse, rememberMe: boolean) => void;
  onGoogleSignIn?: () => void;
}

// Supported views within the unified authentication screen
type Mode = 'login' | 'register' | 'forgot' | 'reset';

// Read the trimmed Google OAuth client ID from Vite environment variables
function getGoogleClientId(): string | undefined {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || undefined;
}

// Validate basic email structure before sending network requests
function validateEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// Enforce client-side password complexity rules matching backend validation
function validatePasswordPolicy(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include at least one number.';
  return null;
}

// Eye toggle icon for showing or masking password input values
const EyeIcon: React.FC<{ open: boolean }> = ({ open }) =>
  open ? (
    <svg width="16" height="16" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  ) : (
    <svg width="16" height="16" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );

// Brand cube emblem used in desktop sidebar and mobile header
const BoxLogo: React.FC = () => (
  <svg
    width="20"
    height="20"
    className="w-5 h-5"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
    <line x1="12" y1="22.08" x2="12" y2="12" />
  </svg>
);

// Multicolor Google G icon rendered inside the Google Sign-In button
const GoogleIcon: React.FC = () => (
  <svg width="16" height="16" className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.7 12.3c0-.7-.1-1.4-.2-2.1H12v4.5h6.6c-.3 1.5-1.1 2.8-2.4 3.7v3h3.9c2.3-2.1 3.6-5.2 3.6-9.1z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.2-4 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1C3.3 21.3 7.3 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.3 14.2c-.2-.7-.4-1.5-.4-2.2s.1-1.5.4-2.2V6.6H1.3C.5 8.2 0 10.1 0 12s.5 3.8 1.3 5.4l4-3.2z"
    />
    <path
      fill="#EA4335"
      d="M12 4.8c1.8 0 3.4.6 4.6 1.8l3.4-3.4C18 1.2 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.6l4 3.1c.9-2.8 3.6-4.9 6.7-4.9z"
    />
  </svg>
);

/**
 * Unified authentication page supporting local sign-in, staff account registration,
 * Google OAuth One Tap sign-in, and password reset request/confirmation flows.
 */
export const AuthPage: React.FC<AuthPageProps> = ({
  onSuccess,
  onGoogleSignIn,
}) => {
  const [mode, setMode] = useState<Mode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [rememberMe, setRememberMe] = useState(false);

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Automatically switch to password reset mode when a reset token query param is present
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tokenFromUrl = params.get('token');
    if (tokenFromUrl) {
      setResetToken(tokenFromUrl);
      setMode('reset');
    }
  }, []);

  // Reset transient feedback banners and visibility toggles when switching views
  const switchMode = (nextMode: Mode) => {
    setMode(nextMode);
    setError(null);
    setSuccess(null);
    setShowPassword(false);
    setShowConfirmPassword(false);
  };

  // Live password requirement indicators shown during registration and password reset
  const passwordChecks = [
    { label: '8+ characters', met: password.length >= 8 },
    { label: 'Uppercase (A-Z)', met: /[A-Z]/.test(password) },
    { label: 'Lowercase (a-z)', met: /[a-z]/.test(password) },
    { label: 'Number (0-9)', met: /[0-9]/.test(password) },
  ];

  // Initialize Google Identity Services prompt and exchange the ID token with the backend
  const handleGoogleSignIn = () => {
    setError(null);
    setSuccess(null);

    if (onGoogleSignIn) {
      onGoogleSignIn();
      return;
    }

    const clientId = getGoogleClientId();
    const googleAccountsId = (
      window as unknown as {
        google?: {
          accounts?: {
            id?: {
              initialize: (cfg: {
                client_id: string;
                callback: (resp: { credential?: string }) => void;
              }) => void;
              prompt: (
                cb?: (notification: {
                  isNotDisplayed?: () => boolean;
                  isSkippedMoment?: () => boolean;
                  getNotDisplayedReason?: () => string;
                  getSkippedReason?: () => string;
                }) => void
              ) => void;
            };
          };
        };
      }
    ).google?.accounts?.id;

    if (!clientId) {
      setError('Google Client ID (VITE_GOOGLE_CLIENT_ID) is not configured.');
      return;
    }

    if (!googleAccountsId) {
      setError(
        'Google Sign-In script is not loaded. Please check your connection and try again.'
      );
      return;
    }

    setSubmitting(true);
    googleAccountsId.initialize({
      client_id: clientId,
      callback: async (response) => {
        if (!response.credential) {
          setSubmitting(false);
          setError('Google Sign-In was cancelled or did not return an identity token.');
          return;
        }

        try {
          const authRes = await googleLoginUser({
            idToken: response.credential,
            rememberMe,
          });
          onSuccess(authRes, rememberMe);
        } catch (err) {
          setError(
            err instanceof Error ? err.message : 'Google Sign-In verification failed.'
          );
        } finally {
          setSubmitting(false);
        }
      },
    });

    // Surface prompt dismissal or browser suppression reasons to the user
    googleAccountsId.prompt((notification) => {
      if (notification.isNotDisplayed?.() || notification.isSkippedMoment?.()) {
        setSubmitting(false);
        const reason =
          notification.getNotDisplayedReason?.() ||
          notification.getSkippedReason?.() ||
          'Sign-in prompt was closed or cancelled.';
        setError(`Google Sign-In cancelled: ${reason}`);
      }
    });
  };

  // Validate inputs and dispatch the appropriate authentication API call for the active mode
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const trimmedEmail = email.trim();

    // Handle password recovery request submission
    if (mode === 'forgot') {
      if (!trimmedEmail || !validateEmail(trimmedEmail)) {
        setError('Please enter a valid email address.');
        return;
      }

      setSubmitting(true);
      try {
        const res = await requestPasswordReset(trimmedEmail);
        setSuccess(res.message);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to process password reset request.'
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Handle password reset confirmation with token and new password
    if (mode === 'reset') {
      if (!resetToken.trim()) {
        setError('Reset token is required.');
        return;
      }

      const policyError = validatePasswordPolicy(password);
      if (policyError) {
        setError(policyError);
        return;
      }

      if (password !== confirmPassword) {
        setError('New password and Confirm Password must match.');
        return;
      }

      setSubmitting(true);
      try {
        const res = await confirmPasswordReset({
          token: resetToken.trim(),
          password,
          confirmPassword,
        });
        setSuccess(res.message);
        setPassword('');
        setConfirmPassword('');
        setResetToken('');
        setMode('login');
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Unable to reset password.'
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Validate shared email and password fields for login and registration
    if (!trimmedEmail || !validateEmail(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (!password) {
      setError('Password is required.');
      return;
    }

    // Enforce additional registration fields and password policy checks
    if (mode === 'register') {
      const trimmedName = fullName.trim();
      if (!trimmedName) {
        setError('Full name is required.');
        return;
      }

      const policyError = validatePasswordPolicy(password);
      if (policyError) {
        setError(policyError);
        return;
      }

      if (password !== confirmPassword) {
        setError('Password and Confirm Password must match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        const res = await registerUser({
          fullName: fullName.trim(),
          email: trimmedEmail,
          password,
          confirmPassword,
        });

        setSuccess(
          res.message || 'Account created with STAFF role. Redirecting...'
        );
        setFullName('');
        setPassword('');
        setConfirmPassword('');

        if (res.token) {
          onSuccess(res, false);
        } else {
          setMode('login');
        }
      } else {
        const res = await loginUser({
          email: trimmedEmail,
          password,
          rememberMe,
        });
        onSuccess(res, rememberMe);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : mode === 'login'
          ? 'Invalid email or password.'
          : 'Registration failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Shared Tailwind classes for standard and password-with-toggle inputs
  const inputBaseClass = [
    'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm',
    'text-slate-900 placeholder:text-slate-400 focus:border-slate-900',
    'focus:outline-none focus:ring-2 focus:ring-slate-900/10 transition',
  ].join(' ');

  const passwordInputClass = [
    'w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-sm',
    'text-slate-900 placeholder:text-slate-400 focus:border-slate-900',
    'focus:outline-none focus:ring-2 focus:ring-slate-900/10 transition',
  ].join(' ');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 grid lg:grid-cols-12">
      {/* Left branding and platform overview panel (desktop only) */}
      <aside className="hidden lg:flex lg:col-span-5 xl:col-span-6 bg-slate-900 text-white p-12 flex-col justify-between relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-[0.06] pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, #ffffff 1px, transparent 0)',
            backgroundSize: '28px 28px',
          }}
        />

        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
            <BoxLogo />
          </div>
          <div>
            <span className="text-base font-semibold tracking-tight block">
              StockCore
            </span>
            <span className="text-xs text-slate-400">
              Retail Inventory &amp; Stock Control
            </span>
          </div>
        </div>

        <div className="relative z-10 max-w-md space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-800 border border-slate-700 text-xs font-medium text-sky-300">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            LKR Multi-Store Operations Portal
          </div>

          <h2 className="text-3xl xl:text-4xl font-semibold tracking-tight leading-tight text-white">
            Precision stock visibility from warehouse to checkout.
          </h2>

          <p className="text-sm text-slate-300 leading-relaxed">
            Manage SKU catalogs, monitor reorder thresholds in real time, and
            enforce role-based permissions across store staff and administrators.
          </p>

          <div className="grid grid-cols-2 gap-4 pt-2">
            <div className="p-4 rounded-xl bg-slate-800/70 border border-slate-800">
              <p className="text-xs font-medium text-slate-400">Access Control</p>
              <p className="mt-1 text-sm font-semibold text-white">
                Role-Based RBAC
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                Staff, Admin &amp; Super Admin tiers
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-800/70 border border-slate-800">
              <p className="text-xs font-medium text-slate-400">Authentication</p>
              <p className="mt-1 text-sm font-semibold text-white">
                Hybrid SSO &amp; JWT
              </p>
              <p className="mt-0.5 text-xs text-slate-400">
                Local credentials + Google Sign-In
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between text-xs text-slate-400 border-t border-slate-800 pt-6">
          <span>Enterprise Inventory Suite</span>
          <span>Currency: LKR (Rs.)</span>
        </div>
      </aside>

      {/* Right authentication card container */}
      <main className="lg:col-span-7 xl:col-span-6 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-[440px]">
          {/* Compact mobile brand header */}
          <div className="flex lg:hidden items-center gap-2.5 mb-6">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-sky-400 flex items-center justify-center">
              <BoxLogo />
            </div>
            <div>
              <span className="text-sm font-semibold text-slate-900 block">
                StockCore
              </span>
              <span className="text-[11px] text-slate-500">
                Retail Inventory System • LKR
              </span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm p-7 sm:p-8 space-y-6">
            {/* Dynamic header copy based on active authentication mode */}
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-widest text-sky-600">
                {mode === 'login' && 'Staff & Admin Portal'}
                {mode === 'register' && 'New Team Onboarding'}
                {mode === 'forgot' && 'Account Recovery'}
                {mode === 'reset' && 'Security Verification'}
              </p>
              <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900">
                {mode === 'login' && 'Welcome back'}
                {mode === 'register' && 'Create Staff Account'}
                {mode === 'forgot' && 'Forgot your password?'}
                {mode === 'reset' && 'Set a new password'}
              </h1>
              <p className="mt-1.5 text-sm text-slate-500 leading-relaxed">
                {mode === 'login' &&
                  'Enter your credentials or continue with Google to access inventory.'}
                {mode === 'register' &&
                  'New accounts are provisioned with default STAFF role access.'}
                {mode === 'forgot' &&
                  'Enter your registered email to receive a single-use reset token.'}
                {mode === 'reset' &&
                  'Paste your reset token and configure a strong new password.'}
              </p>
            </div>

            {/* Mode switcher tabs for Sign In vs. Registration */}
            {(mode === 'login' || mode === 'register') && (
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/60">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`py-2 text-sm font-medium rounded-lg transition-all ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className={`py-2 text-sm font-medium rounded-lg transition-all ${
                    mode === 'register'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register
                </button>
              </div>
            )}

            {/* Error and status notification banners */}
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-xl border border-red-200 bg-red-50/80 text-red-700 text-xs leading-relaxed"
              >
                <span className="font-semibold shrink-0">!</span>
                <span>{error}</span>
              </div>
            )}

            {success && (
              <div
                role="status"
                className="flex items-start gap-2.5 p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/80 text-emerald-800 text-xs leading-relaxed"
              >
                <span className="font-semibold shrink-0">✓</span>
                <span>{success}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Kasun Perera"
                    autoComplete="name"
                    required
                    className={inputBaseClass}
                  />
                </div>
              )}

              {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Work Email
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="staff@store.lk"
                    autoComplete="email"
                    required
                    className={inputBaseClass}
                  />
                </div>
              )}

              {mode === 'reset' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Reset Token
                  </label>
                  <input
                    type="text"
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    placeholder="Paste 64-character hex token"
                    required
                    className={`${inputBaseClass} bg-slate-50 font-mono text-xs`}
                  />
                </div>
              )}

              {(mode === 'login' || mode === 'register' || mode === 'reset') && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-slate-700">
                      {mode === 'reset' ? 'New Password' : 'Password'}
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-medium text-slate-600 hover:text-slate-900 transition"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete={
                        mode === 'login' ? 'current-password' : 'new-password'
                      }
                      required
                      className={passwordInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-700 transition"
                    >
                      <EyeIcon open={showPassword} />
                    </button>
                  </div>

                  {/* Interactive password strength checklist */}
                  {(mode === 'register' || mode === 'reset') && (
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                      {passwordChecks.map((rule) => (
                        <div
                          key={rule.label}
                          className={`flex items-center gap-1.5 text-[11px] px-2 py-1 rounded-md border transition-colors ${
                            rule.met
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                              : 'bg-slate-50 border-slate-200/70 text-slate-500'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              rule.met ? 'bg-emerald-500' : 'bg-slate-300'
                            }`}
                          />
                          <span>{rule.label}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {(mode === 'register' || mode === 'reset') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Confirm Password
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      autoComplete="new-password"
                      required
                      className={passwordInputClass}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={
                        showConfirmPassword
                          ? 'Hide confirm password'
                          : 'Show confirm password'
                      }
                      className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-400 hover:text-slate-700 transition"
                    >
                      <EyeIcon open={showConfirmPassword} />
                    </button>
                  </div>
                </div>
              )}

              {mode === 'login' && (
                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                    />
                    <span>Keep me signed in</span>
                  </label>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 active:bg-slate-950 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2 shadow-xs"
              >
                <span>
                  {submitting
                    ? mode === 'login'
                      ? 'Signing in...'
                      : mode === 'register'
                      ? 'Creating account...'
                      : mode === 'forgot'
                      ? 'Sending instructions...'
                      : 'Resetting password...'
                    : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                    ? 'Create Staff Account'
                    : mode === 'forgot'
                    ? 'Send Reset Link'
                    : 'Update Password'}
                </span>
              </button>
            </form>

            {/* Navigation links for returning from recovery flows */}
            {(mode === 'forgot' || mode === 'reset') && (
              <div className="flex items-center justify-between pt-4 border-t border-slate-100 text-xs">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 transition"
                >
                  <span>&larr;</span>
                  <span>Back to Sign In</span>
                </button>

                {mode === 'forgot' && (
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="font-medium text-sky-600 hover:text-sky-700 transition"
                  >
                    Have a token? Reset now
                  </button>
                )}
              </div>
            )}

            {/* Google OAuth sign-in section (login mode only) */}
            {mode === 'login' && (
              <div className="space-y-4 pt-1">
                <div className="relative flex items-center justify-center">
                  <div className="border-t border-slate-200 w-full" />
                  <span className="bg-white px-3 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                    Or continue with
                  </span>
                  <div className="border-t border-slate-200 w-full" />
                </div>

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleGoogleSignIn}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-medium hover:bg-slate-50 active:bg-slate-100 disabled:opacity-60 disabled:cursor-not-allowed transition flex items-center justify-center gap-2.5"
                >
                  <GoogleIcon />
                  <span>Sign in with Google</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};