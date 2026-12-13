import type { ReferralStatus } from './types';

export const DEFAULT_ACKNOWLEDGEMENT_TIMEOUT_MS = 5 * 60_000;

export type ReceiverAction = 'acknowledge' | 'accept' | 'need_info' | 'declined';

const RESPONDABLE_STATUSES: readonly ReferralStatus[] = [
  'sent',
  'seen',
  'acknowledged',
  'need_info',
];

export function isAwaitingReceiverAction(status: ReferralStatus): boolean {
  return RESPONDABLE_STATUSES.includes(status);
}

export function getAcknowledgementTimeoutMs(value = process.env.REFERRAL_ACK_TIMEOUT_MS): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 10_000
    ? Math.min(parsed, 24 * 60 * 60_000)
    : DEFAULT_ACKNOWLEDGEMENT_TIMEOUT_MS;
}

export function elapsedSince(isoTime: string | undefined, nowMs = Date.now()): number {
  if (!isoTime) return 0;
  const timestamp = Date.parse(isoTime);
  return Number.isFinite(timestamp) ? Math.max(0, nowMs - timestamp) : 0;
}

export function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
    : `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
}
