import nodemailer from 'nodemailer';
import type { NotificationType } from './notificationService';

// Notification categories eligible to trigger outbound email alerts
const EMAIL_ENABLED_TYPES = new Set<NotificationType>([
  'OUT_OF_STOCK',
  'LOW_STOCK',
  'ACCOUNT_ADMIN',
]);

// Tracks last alert timestamps by recipient, notification type, and entity to prevent alert spam
const cooldownMap = new Map<string, number>();
const COOLDOWN_MS = 15 * 60 * 1000;

/**
 * Builds an SMTP transporter using environment configuration, or returns null
 * when required SMTP credentials are not configured.
 */
function getTransporter() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
}

/**
 * Sends an email alert for critical stock or administrative notifications,
 * enforcing a 15-minute cooldown per recipient and entity and logging delivery errors.
 */
export async function sendNotificationEmailAlert(params: {
  recipientEmail?: string | null;
  recipientUserId: string;
  type: NotificationType;
  title: string;
  message: string;
  entityType?: string | null;
  entityId?: string | null;
}): Promise<void> {
  // Skip non-email notification types or recipients without a valid email address
  if (!EMAIL_ENABLED_TYPES.has(params.type)) return;
  if (!params.recipientEmail) return;

  // Suppress duplicate alerts within the cooldown window for the same recipient and entity
  const dedupeKey = `${params.recipientUserId}:${params.type}:${params.entityType ?? ''}:${params.entityId ?? ''}`;
  const lastSent = cooldownMap.get(dedupeKey) ?? 0;
  if (Date.now() - lastSent < COOLDOWN_MS) return;

  const transporter = getTransporter();
  if (!transporter) return;

  const from = process.env.SMTP_FROM || process.env.SMTP_USER!;

  try {
    await transporter.sendMail({
      from,
      to: params.recipientEmail,
      subject: `[Inventory Alert] ${params.title}`,
      text: `${params.title}\n\n${params.message}\n\nType: ${params.type}`,
    });

    // Record send time only after successful dispatch
    cooldownMap.set(dedupeKey, Date.now());
  } catch (err) {
    console.error('Failed to send email alert:', err);
  }
}