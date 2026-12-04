import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import { buildCreatePostBody, parseMediaEntries } from '../nodes/PostSyncer/postBuilder';
import { verifyPostSyncerWebhookSignature } from '../nodes/PostSyncer/webhookSignature';

describe('n8n PostSyncer postBuilder', () => {
	it('parses mixed media library IDs and public URLs', () => {
		expect(parseMediaEntries(['9051, https://cdn.postsyncer.com/examples/latte-art.jpg\n9052'])).toEqual([
			9051,
			'https://cdn.postsyncer.com/examples/latte-art.jpg',
			9052,
		]);
	});

	it('builds a scheduled post payload with first comment and accounts matching API v1', () => {
		const body = buildCreatePostBody({
			workspaceId: 12,
			scheduleType: 'schedule',
			text: 'Spring menu starts today.',
			mediaItems: ['9051, https://cdn.postsyncer.com/examples/latte-art.jpg'],
			firstComment: 'Find us at 14 Mill Lane.',
			firstCommentDelay: 5,
			accountIds: [301, 302],
			scheduleDate: '2030-03-15',
			scheduleTime: '09:00',
			scheduleTimezone: 'Europe/London',
			useAccountDefaults: false,
			labels: [4, 7],
			campaignId: 9,
		});

		expect(body).toEqual({
			workspace_id: 12,
			schedule_type: 'schedule',
			content: [
				{
					text: 'Spring menu starts today.',
					media: [9051, 'https://cdn.postsyncer.com/examples/latte-art.jpg'],
				},
				{
					text: 'Find us at 14 Mill Lane.',
					is_first_comment: true,
					first_comment_delay: 5,
				},
			],
			accounts: [{ id: 301 }, { id: 302 }],
			schedule_for: {
				date: '2030-03-15',
				time: '09:00',
				timezone: 'Europe/London',
			},
			use_account_defaults: false,
			labels: [4, 7],
			campaign_id: 9,
		});
	});

	it('omits schedule_for for draft and publish_now', () => {
		const body = buildCreatePostBody({
			workspaceId: 12,
			scheduleType: 'publish_now',
			text: 'Going live now',
			scheduleDate: '2030-03-15',
			scheduleTime: '09:00',
		});

		expect(body.schedule_for).toBeUndefined();
		expect(body.accounts).toBeUndefined();
	});
});

describe('n8n PostSyncer Standard Webhooks verification', () => {
	const keyBytes = Buffer.from('super-secret-signing-key-bytes');
	const secret = `whsec_${keyBytes.toString('base64')}`;
	const rawBody = JSON.stringify({
		type: 'post.published',
		id: '01q9aa9wn8k5r6t1n0xwdq7h3m',
		workspace_id: 12,
		data: { id: 4182 },
	});
	const webhookId = '01q9aa9wn8k5r6t1n0xwdq7h3m';
	const now = 1900000000;
	const sign = (ts: number, body = rawBody) =>
		`v1,${createHmac('sha256', keyBytes).update(`${webhookId}.${ts}.${body}`, 'utf8').digest('base64')}`;

	it('accepts a valid Standard Webhooks signature (and space-separated multi-signatures)', () => {
		expect(
			verifyPostSyncerWebhookSignature({
				rawBody,
				secret,
				webhookId,
				webhookTimestamp: String(now),
				webhookSignature: sign(now),
				nowSeconds: now + 30,
			}),
		).toBe(true);

		expect(
			verifyPostSyncerWebhookSignature({
				rawBody,
				secret,
				webhookId,
				webhookTimestamp: String(now),
				webhookSignature: `v1,invalidSig== ${sign(now)}`,
				nowSeconds: now + 30,
			}),
		).toBe(true);
	});

	it('rejects tampered bodies and stale timestamps (>5 min)', () => {
		expect(
			verifyPostSyncerWebhookSignature({
				rawBody: `${rawBody} `,
				secret,
				webhookId,
				webhookTimestamp: String(now),
				webhookSignature: sign(now),
				nowSeconds: now,
			}),
		).toBe(false);

		expect(
			verifyPostSyncerWebhookSignature({
				rawBody,
				secret,
				webhookId,
				webhookTimestamp: String(now - 301),
				webhookSignature: sign(now - 301),
				nowSeconds: now,
			}),
		).toBe(false);
	});
});
