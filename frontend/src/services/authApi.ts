// Supported RBAC role tiers for StockCore authenticated users
export type UserRole = 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';

// User profile fields returned across sign-in, registration, and OAuth endpoints
export interface AuthUser {
  id?: string;
  fullName?: string;
  full_name?: string;
  email: string;
  role?: UserRole | string;
}

// Normalized authentication payload returned to UI callers
export interface AuthResponse {
  token: string;
  refreshToken?: string;
  message?: string;
  user?: AuthUser;
}

// Base backend URL with trailing slashes stripped for safe endpoint joining
const API_BASE_URL =
  import.meta.env.VITE_API_URL?.replace(/\/$/, '') || 'http://localhost:5000';

/**
 * Registers a new user account via the backend and normalizes token/user fields.
 */
export async function registerUser(payload: {
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
}): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Registration failed (${res.status})`);
  }

  return {
    token: data.token || data.accessToken || '',
    refreshToken: data.refreshToken,
    message: data.message,
    user: data.user || {
      fullName: payload.fullName,
      email: payload.email,
      role: 'STAFF',
    },
  };
}

/**
 * Authenticates an existing user with email and password and requires an access token.
 */
export async function loginUser(payload: {
  email: string;
  password: string;
  rememberMe: boolean;
}): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Invalid email or password (${res.status})`);
  }

  const token = data.token || data.accessToken;
  if (!token) {
    throw new Error('Authentication succeeded, but no token was returned.');
  }

  return {
    token,
    refreshToken: data.refreshToken,
    message: data.message,
    user: data.user || { email: payload.email },
  };
}

/**
 * Notifies the backend to revoke the refresh token session while letting the
 * client clear local/session storage regardless of network errors.
 */
export async function logoutUser(refreshToken?: string): Promise<void> {
  try {
    await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    // Even if network fails, client clears local/session auth state
  }
}

/**
 * Exchanges a Google OAuth ID token for a StockCore session token and user profile.
 */
export async function googleLoginUser(payload: {
  idToken: string;
  rememberMe: boolean;
}): Promise<AuthResponse> {
  const res = await fetch(`${API_BASE_URL}/api/auth/google`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Google Sign-In failed (${res.status})`);
  }

  const token = data.token || data.accessToken;
  if (!token) {
    throw new Error('Google Sign-In succeeded, but no token was returned.');
  }

  return {
    token,
    refreshToken: data.refreshToken,
    message: data.message,
    user: data.user,
  };
}

/**
 * Initiates a password reset request for the provided email address.
 */
export async function requestPasswordReset(
  email: string
): Promise<{ message: string }> {
  const res = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Unable to request password reset.');
  }

  return {
    message:
      data.message ||
      'If an account exists with that email address, password reset instructions have been issued.',
  };
}

/**
 * Completes a password reset using a verification token and matching new password.
 */
export async function confirmPasswordReset(payload: {
  token: string;
  password: string;
  confirmPassword: string;
}): Promise<{ message: string }> {
  const res = await fetch(`${API_BASE_URL}/api/auth/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || 'Unable to reset password.');
  }

  return { message: data.message || 'Password updated successfully.' };
}