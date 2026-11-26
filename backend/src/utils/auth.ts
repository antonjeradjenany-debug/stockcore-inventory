import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import crypto from 'crypto';
import { env } from '../config/env';

// Claims embedded in signed access and refresh JWTs
export interface JwtUserPayload {
  userId: string;
  email: string;
  role: string;
}

// Cost factor used when generating bcrypt password hashes
const SALT_ROUNDS = 12;

/**
 * Hashes a plain-text password using bcrypt with the configured salt rounds.
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

/**
 * Verifies a plain-text password candidate against a stored bcrypt hash.
 */
export async function comparePassword(
  plainPassword: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

/**
 * Signs a short-lived JWT access token using the access secret and configured expiry.
 */
export function signAccessToken(payload: JwtUserPayload): string {
  const options: SignOptions = {
    expiresIn: env.jwt.accessExpiresIn as SignOptions['expiresIn'],
  };

  return jwt.sign(payload, env.jwt.accessSecret, options);
}

/**
 * Signs a longer-lived JWT refresh token using the refresh secret and configured expiry.
 */
export function signRefreshToken(payload: JwtUserPayload): string {
  const options: SignOptions = {
    expiresIn: env.jwt.refreshExpiresIn as SignOptions['expiresIn'],
  };

  return jwt.sign(payload, env.jwt.refreshSecret, options);
}

/**
 * Verifies a JWT access token signature and expiration, returning the decoded payload.
 */
export function verifyAccessToken(token: string): JwtUserPayload {
  return jwt.verify(token, env.jwt.accessSecret) as JwtUserPayload;
}

/**
 * Verifies a JWT refresh token signature and expiration, returning the decoded payload.
 */
export function verifyRefreshToken(token: string): JwtUserPayload {
  return jwt.verify(token, env.jwt.refreshSecret) as JwtUserPayload;
}

/**
 * Computes a deterministic SHA-256 hex digest of a raw token for safe database lookup
 * and session storage.
 */
export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}