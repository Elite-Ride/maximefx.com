import { dispatchWebhookEvent } from './api';
import {
  loadMemberWebhookEndpoints,
  recordWebhookDeliveryResult,
} from './firestoreStore';
import type { WebhookLifecycleEvent } from '../types';

/**
 * Fires a signed lifecycle webhook event to all active member endpoints
 * subscribed to that event type, then records delivery telemetry in Firestore.
 * Completely non-blocking so downstream endpoint outages never break core app flows.
 */
export async function dispatchLifecycleEventToEndpoints(
  uid: string,
  eventType: WebhookLifecycleEvent,
  data: Record<string, unknown>,
): Promise<void> {
  if (!uid) return;
  try {
    const endpoints = await loadMemberWebhookEndpoints(uid);
    const matching = endpoints
      .filter((ep) => ep.active && ep.events.includes(eventType))
      .slice(0, 10);
    if (matching.length === 0) return;

    const { results } = await dispatchWebhookEvent({
      eventType,
      data,
      endpoints: matching.map((ep) => ({
        endpointId: ep.id,
        url: ep.url,
        secretVersion: ep.secretVersion || 1,
      })),
    });

    await Promise.allSettled(
      results.map((result) =>
        recordWebhookDeliveryResult(result.endpointId, {
          deliveredAt: result.deliveredAt || new Date().toISOString(),
          statusCode: result.statusCode,
          latencyMs: result.latencyMs,
          eventType,
          error: result.error,
        }),
      ),
    );
  } catch {
    // Non-blocking: ignore endpoint or network failures during lifecycle fan-out
  }
}

export function maskLicenseKeyForWebhook(licenseKey: string): string {
  const parts = String(licenseKey || '').split('-');
  if (parts.length < 2) return 'MFX-••••';
  return `${parts[0]}-••••-••••-${parts[parts.length - 1]}`;
}
