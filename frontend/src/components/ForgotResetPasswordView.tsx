import React, { useEffect, useState } from 'react';
import emailjs from '@emailjs/browser';

// Props controlling initial recovery view state and post-reset navigation callbacks
interface ForgotResetPasswordViewProps {
  initialEmail?: string;
  initialStep?: 'request' | 'reset';
  onBackToLogin?: () => void;
  onResetSuccess?: () => void;
}

// Base backend URL and EmailJS client configuration loaded from Vite environment variables
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

const EMAILJS_SERVICE_ID = import.meta.env.VITE_EMAILJS_SERVICE_ID || '';
const EMAILJS_TEMPLATE_ID = import.meta.env.VITE_EMAILJS_TEMPLATE_ID || '';
const EMAILJS_PUBLIC_KEY = import.meta.env.VITE_EMAILJS_PUBLIC_KEY || '';

// Eye icon toggling visibility for password inputs
const EyeToggleIcon: React.FC<{ visible: boolean }> = ({ visible }) =>
  visible ? (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-4 h-4"
      aria-hidden="true"
    >
      <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.85 21.85 0 0 1-2.16 3.19" />
      <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  ) : (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="w-4 h-4"
      aria-hidden="true"
    >
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );

/**
 * Two-step password recovery component that requests a 6-digit reset code from
 * the backend, delivers it via EmailJS, tracks code expiration, and confirms
 * the password change.
 */
export const ForgotResetPasswordView: React.FC<ForgotResetPasswordViewProps> = ({
  initialEmail = '',
  initialStep = 'request',
  onBackToLogin,
  onResetSuccess,
}) => {
  const [step, setStep] = useState<'request' | 'reset'>(initialStep);
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Decrement the reset-code expiration countdown once per second while active
  useEffect(() => {
    if (secondsLeft <= 0) return;

    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [secondsLeft]);

  // Format remaining seconds as MM:SS
  const formatTimer = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  // Live password strength and confirmation checks
  const checks = {
    length: newPassword.length >= 8,
    upper: /[A-Z]/.test(newPassword),
    lower: /[a-z]/.test(newPassword),
    number: /[0-9]/.test(newPassword),
    match: newPassword.length > 0 && newPassword === confirmPassword,
  };
  const isPasswordValid =
    checks.length && checks.upper && checks.lower && checks.number;

  // Dispatch the generated reset code to the user's inbox using EmailJS
  const sendCodeViaEmailJs = async (
    targetEmail: string,
    fullName: string,
    resetCode: string,
    expiresSeconds: number
  ) => {
    if (!EMAILJS_SERVICE_ID || !EMAILJS_TEMPLATE_ID || !EMAILJS_PUBLIC_KEY) {
      throw new Error(
        'EmailJS environment variables are missing. Please set VITE_EMAILJS_SERVICE_ID, VITE_EMAILJS_TEMPLATE_ID, and VITE_EMAILJS_PUBLIC_KEY.'
      );
    }

    const expiryMinutes = Math.max(1, Math.round(expiresSeconds / 60));

    await emailjs.send(
      EMAILJS_SERVICE_ID,
      EMAILJS_TEMPLATE_ID,
      {
        to_email: targetEmail,
        email: targetEmail,
        to_name: fullName,
        reset_code: resetCode,
        expiry_minutes: String(expiryMinutes),
      },
      { publicKey: EMAILJS_PUBLIC_KEY }
    );
  };

  // Request a reset code from the API and forward it through EmailJS
  const requestAndSendCode = async (targetEmail: string) => {
    setError(null);
    setSuccess(null);

    const cleanEmail = targetEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Please enter your work email address.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/request-reset-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Unable to generate reset code.');
      }

      await sendCodeViaEmailJs(
        data.email || cleanEmail,
        data.fullName || 'User',
        String(data.resetCode),
        Number(data.expiresInSeconds || 600)
      );

      // Advance to the verification step and start the expiration timer
      setEmail(data.email || cleanEmail);
      setSecondsLeft(Number(data.expiresInSeconds || 600));
      setStep('reset');
      setSuccess(
        `A 6-digit reset code has been sent to ${data.email || cleanEmail}.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to send reset code.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  // Submit the initial email form to request a reset code
  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestAndSendCode(email);
  };

  // Validate code format and password rules before submitting the password reset
  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = code.trim();

    if (!cleanEmail) {
      setError('Please enter your email address.');
      return;
    }

    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Please enter the 6-digit code sent to your email.');
      return;
    }

    if (!isPasswordValid) {
      setError(
        'Password must be at least 8 characters with uppercase, lowercase, and a number.'
      );
      return;
    }

    if (!checks.match) {
      setError('New password and confirm password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          code: cleanCode,
          newPassword,
          confirmPassword,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to reset password.');
      }

      // Clear sensitive reset fields after a successful password update
      setCode('');
      setNewPassword('');
      setConfirmPassword('');
      setSecondsLeft(0);
      setSuccess(
        data.message ||
          'Password reset successful. You can now sign in with your new password.'
      );
      onResetSuccess?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to reset password.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto p-6 rounded-2xl border border-slate-200 bg-white space-y-5">
      {/* Header describing the active recovery step */}
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-600">
          Account Recovery
        </p>
        <h2 className="text-xl font-bold text-slate-900 mt-1">
          {step === 'request' ? 'Forgot your password?' : 'Reset your password'}
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          {step === 'request'
            ? 'Enter your registered email to receive a 6-digit reset code via EmailJS.'
            : `Enter the 6-digit code sent to ${email || 'your email'} and set a new password.`}
        </p>
      </div>

      {/* Error and confirmation feedback banners */}
      {error && (
        <div
          role="alert"
          className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs font-medium text-red-700"
        >
          {error}
        </div>
      )}

      {success && (
        <div
          role="status"
          className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800"
        >
          {success}
        </div>
      )}

      {step === 'request' ? (
        /* Step 1: Request a 6-digit reset code by work email */
        <form onSubmit={handleRequestSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Work Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="name@company.com"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
          >
            {submitting ? 'Sending Code...' : 'Send Reset Code'}
          </button>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
            {onBackToLogin ? (
              <button
                type="button"
                onClick={onBackToLogin}
                className="font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                &larr; Back to Sign In
              </button>
            ) : (
              <span />
            )}

            <button
              type="button"
              onClick={() => {
                setError(null);
                setSuccess(null);
                setStep('reset');
              }}
              className="font-medium text-sky-600 hover:text-sky-700 cursor-pointer"
            >
              Have a code? Reset now
            </button>
          </div>
        </form>
      ) : (
        /* Step 2: Verify the reset code and set a new password */
        <form onSubmit={handleResetSubmit} className="space-y-4">
          {/* Expiration countdown and resend trigger */}
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500">
              {secondsLeft > 0 ? (
                <>
                  Code expires in:{' '}
                  <strong className="font-mono text-slate-900">
                    {formatTimer(secondsLeft)}
                  </strong>
                </>
              ) : (
                'Enter your 6-digit code to reset'
              )}
            </span>

            <button
              type="button"
              disabled={submitting || secondsLeft > 0}
              onClick={() => requestAndSendCode(email)}
              className="font-medium text-sky-600 hover:text-sky-700 disabled:text-slate-400 cursor-pointer disabled:cursor-not-allowed"
            >
              Resend Code
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Work Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="name@company.com"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              6-Digit Reset Code
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              required
              placeholder="123456"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tracking-widest text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              New Password
            </label>
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={
                  showNewPassword ? 'Hide new password' : 'Show new password'
                }
                className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <EyeToggleIcon visible={showNewPassword} />
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Confirm New Password
            </label>
            <div className="relative">
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={
                  showConfirmPassword
                    ? 'Hide confirm password'
                    : 'Show confirm password'
                }
                className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <EyeToggleIcon visible={showConfirmPassword} />
              </button>
            </div>
          </div>

          {/* Live checklist of password complexity and matching rules */}
          <ul className="text-[11px] space-y-1 text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200/80">
            <li
              className={checks.length ? 'text-emerald-700 font-medium' : ''}
            >
              {checks.length ? '✓' : '•'} At least 8 characters
            </li>
            <li
              className={
                checks.upper && checks.lower
                  ? 'text-emerald-700 font-medium'
                  : ''
              }
            >
              {checks.upper && checks.lower ? '✓' : '•'} Uppercase &amp;
              lowercase letters
            </li>
            <li
              className={checks.number ? 'text-emerald-700 font-medium' : ''}
            >
              {checks.number ? '✓' : '•'} At least one number
            </li>
            <li className={checks.match ? 'text-emerald-700 font-medium' : ''}>
              {checks.match ? '✓' : '•'} Passwords match
            </li>
          </ul>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setSuccess(null);
                setStep('request');
              }}
              className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
            >
              {submitting ? 'Resetting Password...' : 'Reset Password'}
            </button>
          </div>

          {onBackToLogin && (
            <div className="pt-2 border-t border-slate-100 text-center">
              <button
                type="button"
                onClick={onBackToLogin}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                &larr; Back to Sign In
              </button>
            </div>
          )}
        </form>
      )}
    </div>
  );
};