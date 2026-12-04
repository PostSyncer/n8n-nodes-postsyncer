import { createHmac, timingSafeEqual } from 'crypto';

const DEFAULT_TOLERANCE_SECONDS = 300;
const SECRET_PREFIX = 'whsec_';

export interface WebhookVerificationInput {
	rawBody: string;
	secret: string;
	webhookId: string;
	webhookTimestamp: string;
	webhookSignature: string;
	nowSeconds?: number;
	toleranceSeconds?: number;
}

/**
 * Verifies a Standard Webhooks signature sent by PostSyncer:
 * HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{rawBody}` keyed by
 * the base64-decoded bytes after `whsec_`, compared in constant time against
 * space-separated `v1,<base64>` candidates in `webhook-signature`.
 */
export function verifyPostSyncerWebhookSignature(input: WebhookVerificationInput): boolean {
	const {
		rawBody,
		secret,
		webhookId,
		webhookTimestamp,
		webhookSignature,
		nowSeconds = Math.floor(Date.now() / 1000),
		toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
	} = input;

	if (!secret || !webhookId || !webhookTimestamp || !webhookSignature) {
		return false;
	}

	const parsedTimestamp = Number(webhookTimestamp);
	if (!Number.isFinite(parsedTimestamp) || Math.abs(nowSeconds - parsedTimestamp) > toleranceSeconds) {
		return false;
	}

	const rawSecret = secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : secret;
	const keyBytes = Buffer.from(rawSecret, 'base64');
	if (keyBytes.length === 0) {
		return false;
	}

	const signedPayload = `${webhookId}.${webhookTimestamp}.${rawBody}`;
	const expected = `v1,${createHmac('sha256', keyBytes).update(signedPayload, 'utf8').digest('base64')}`;
	const expectedBuf = Buffer.from(expected, 'utf8');

	const candidates = webhookSignature.trim().split(/\s+/);
	for (const candidate of candidates) {
		const candidateBuf = Buffer.from(candidate, 'utf8');
		if (candidateBuf.length === expectedBuf.length && timingSafeEqual(expectedBuf, candidateBuf)) {
			return true;
		}
	}

	return false;
}
