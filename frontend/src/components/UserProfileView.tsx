import React, { useEffect, useState } from 'react';

// Supported RBAC role identifiers alongside any custom role string
type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'STAFF' | string;

// Account profile record returned by the /api/profile endpoints
interface UserProfileData {
  id: string | number;
  fullName: string;
  email: string;
  role: UserRole;
  authProvider?: 'local' | 'google' | string;
  status?: string;
}

// Props required to authenticate profile requests and notify parent UI of updates
interface UserProfileViewProps {
  token: string;
  onProfileUpdated?: (updated: { fullName: string }) => void;
}

// Base URL for StockCore backend API endpoints
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

// Eye toggle icon for showing or masking password fields
const EyeIcon: React.FC<{ visible: boolean }> = ({ visible }) =>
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
 * Account settings view displaying read-only role and authentication status,
 * an editable profile form for full name, and a password change form for local
 * credential accounts.
 */
export const UserProfileView: React.FC<UserProfileViewProps> = ({
  token,
  onProfileUpdated,
}) => {
  const [profile, setProfile] = useState<UserProfileData | null>(null);
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Bearer token and JSON content headers for authenticated profile mutations
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  // Fetch the authenticated user's profile on mount or when token changes
  useEffect(() => {
    let active = true;

    async function loadProfile() {
      setLoading(true);
      setError(null);

      try {
        const res = await fetch(`${API_BASE}/api/profile`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.message || 'Unable to load profile.');
        }
        if (active) {
          setProfile(data);
          setFullName(data.fullName || '');
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Error loading profile.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    loadProfile();
    return () => {
      active = false;
    };
  }, [token]);

  // Validate and persist updates to permitted profile fields (full name)
  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }

    setSavingProfile(true);
    try {
      const res = await fetch(`${API_BASE}/api/profile`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ fullName: trimmedName }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Unable to update profile.');
      }

      const nextProfile: UserProfileData = {
        ...(profile as UserProfileData),
        ...(data.profile || { fullName: trimmedName }),
      };
      setProfile(nextProfile);
      setFullName(nextProfile.fullName);
      setSuccess(data.message || 'Profile updated successfully.');
      onProfileUpdated?.({ fullName: nextProfile.fullName });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to update profile.'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  // Validate password complexity and confirmation before submitting password change
  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      setError(
        'Please fill out current password, new password, and confirmation.'
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('New password and confirm password do not match.');
      return;
    }

    if (
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      setError(
        'Password must be at least 8 characters with uppercase, lowercase, and a number.'
      );
      return;
    }

    setChangingPassword(true);
    try {
      const res = await fetch(`${API_BASE}/api/profile/change-password`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Unable to change password.');
      }

      // Reset password inputs and visibility toggles after success
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setSuccess(data.message || 'Password updated successfully.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to change password.'
      );
    } finally {
      setChangingPassword(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 rounded-2xl border border-slate-200 bg-white text-sm text-slate-500">
        Loading profile details...
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="p-6 rounded-2xl border border-red-200 bg-red-50 text-sm text-red-700">
        {error || 'Profile could not be loaded.'}
      </div>
    );
  }

  const isPasswordAuth = profile.authProvider !== 'google';
  const accountStatus = profile.status || 'Active';

  return (
    <div className="max-w-3xl space-y-6">
      {/* View heading and description */}
      <div>
        <h1 className="text-xl font-semibold text-slate-900">User Profile</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          View your account details, update permitted profile information, and
          manage password security.
        </p>
      </div>

      {/* Error and confirmation feedback banners */}
      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-xl border border-red-200 bg-red-50 text-xs font-medium text-red-700"
        >
          {error}
        </div>
      )}

      {success && (
        <div
          role="status"
          className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800"
        >
          {success}
        </div>
      )}

      {/* Read-only Role & Account Status Summary */}
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl border border-slate-200 bg-white">
          <p className="text-xs font-medium text-slate-500">Assigned Role</p>
          <p className="mt-1.5 text-sm font-semibold text-slate-900">
            {profile.role}
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            Managed by system administrators
          </p>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 bg-white">
          <p className="text-xs font-medium text-slate-500">Account Status</p>
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                accountStatus.toLowerCase() === 'active'
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
              }`}
            />
            <span className="text-sm font-semibold text-slate-900">
              {accountStatus}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Sign-in method: {isPasswordAuth ? 'Email & Password' : 'Google OAuth'}
          </p>
        </div>
      </div>

      {/* Permitted Profile Fields Form */}
      <form
        onSubmit={handleProfileSave}
        className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4"
      >
        <h2 className="text-base font-semibold text-slate-900">
          Profile Information
        </h2>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            Email Address
          </label>
          <input
            type="email"
            value={profile.email}
            disabled
            className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2.5 text-sm text-slate-600 cursor-not-allowed"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            Full Name
          </label>
          <input
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>

        <div className="pt-1">
          <button
            type="submit"
            disabled={savingProfile}
            className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
          >
            {savingProfile ? 'Saving...' : 'Save Profile'}
          </button>
        </div>
      </form>

      {/* Change Password Form (only for password-based accounts) */}
      {isPasswordAuth ? (
        <form
          onSubmit={handlePasswordChange}
          className="p-6 rounded-2xl border border-slate-200 bg-white space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Change Password
          </h2>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Current Password
            </label>
            <div className="relative">
              <input
                type={showCurrentPassword ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-10 py-2.5 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowCurrentPassword((prev) => !prev)}
                aria-label={
                  showCurrentPassword
                    ? 'Hide current password'
                    : 'Show current password'
                }
                className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800 transition cursor-pointer"
              >
                <EyeIcon visible={showCurrentPassword} />
              </button>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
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
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800 transition cursor-pointer"
                >
                  <EyeIcon visible={showNewPassword} />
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
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800 transition cursor-pointer"
                >
                  <EyeIcon visible={showConfirmPassword} />
                </button>
              </div>
            </div>
          </div>

          <div className="pt-1">
            <button
              type="submit"
              disabled={changingPassword}
              className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
            >
              {changingPassword ? 'Updating Password...' : 'Update Password'}
            </button>
          </div>
        </form>
      ) : (
        /* Informational notice for Google OAuth accounts that do not use local passwords */
        <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50 text-xs text-slate-600">
          Your account uses Google Sign-In, so password changes are managed
          through your Google account.
        </div>
      )}
    </div>
  );
};