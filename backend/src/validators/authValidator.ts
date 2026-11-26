import { z } from 'zod';

// Shared password complexity policy enforced across registration and password reset flows
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

// Payload validation schema for local account registration
export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required').max(120),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Please enter a valid email address'),
    password: passwordSchema,
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Password and confirmation do not match',
    path: ['confirmPassword'],
  });

// Payload validation schema for email/password sign-in
export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(false),
});

// Payload validation schema for Google OAuth ID token authentication
export const googleAuthSchema = z.object({
  idToken: z.string().min(1, 'Google ID token is required'),
  rememberMe: z.boolean().optional().default(false),
});

// Payload validation schema for initiating a password reset request
export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email('Please enter a valid email address'),
});

// Payload validation schema for completing a password reset with a verification token
export const resetPasswordSchema = z
  .object({
    token: z.string().min(16, 'Invalid or missing reset token'),
    password: passwordSchema,
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Password and confirmation do not match',
    path: ['confirmPassword'],
  });