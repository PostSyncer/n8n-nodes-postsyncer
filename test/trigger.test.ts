import { createHmac } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import type { IDataObject, IHookFunctions, IWebhookFunctions, INodePropertyOptions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { PostSyncerTrigger } from '../nodes/PostSyncer/PostSyncerTrigger.node';

const BASE_URL = 'https://postsyncer.com/api/v1';
const HOOK_URL = 'https://n8n.example.com/webhook/6f1c2a9e-4b7d-4c3e-9a51-0d8e2f7b3c14/webhook';
const keyBytes = Buffer.from('super-secret-signing-key-bytes');
const SECRET = `whsec_${keyBytes.toString('base64')}`;
const NEW_SECRET = `whsec_${Buffer.from('a-new-signing-key-for-the-new-hook').toString('base64')}`;
const rawBody = JSON.stringify({
	type: 'comment.received',
	id: '01q9aa9wn8k5r6t1n0xwdq7h3m',
	workspace_id: 12,
	data: { post: { id: 4821, workspace_id: 12 } },
});

type Request = { method: string; url: string; body?: IDataObject };

/** A hook context like n8n's, with PostSyncer's answers to the node's requests, recording each request. */
function hookContext(staticData: IDataObject, hooks: IDataObject[]) {
	const requests: Request[] = [];
	const context = {
		getWorkflowStaticData: () => staticData,
		getNodeWebhookUrl: () => HOOK_URL,
		getNodeParameter: (name: string) => ({ workspaceId: 12, events: ['comment.received'] })[name],
		getCredentials: async () => ({ baseUrl: BASE_URL }),
		getWorkflow: () => ({ name: 'Reply to comments' }),
		getNode: () => ({ name: 'PostSyncer Trigger' }),
		helpers: {
			httpRequestWithAuthentication: async (_credential: string, request: Request) => {
				requests.push({ method: request.method, url: request.url, body: request.body });
				if (request.method === 'GET') return hooks;
				if (request.method === 'POST') return { id: 78, url: HOOK_URL, active: true, secret: NEW_SECRET };
				return { message: 'Webhook deleted.' };
			},
		},
	};

	return { context: context as unknown as IHookFunctions, requests };
}

/** What n8n does when it activates a trigger: checkExists, then create when it says no. */
async function activate(context: IHookFunctions): Promise<void> {
	const methods = new PostSyncerTrigger().webhookMethods.default;
	if (!(await methods.checkExists.call(context))) {
		await methods.create.call(context);
	}
}

/** A request reaching the trigger's address, and what the trigger answered. */
async function receive(staticData: IDataObject, headers: Record<string, string>, parameters: IDataObject = {}) {
	const response: { code?: number; body?: string } = {};
	const res = {
		status(code: number) {
			response.code = code;
			return res;
		},
		send(body: string) {
			response.body = body;
			return res;
		},
	};
	const context = {
		getRequestObject: () => ({ rawBody: Buffer.from(rawBody) }),
		getHeaderData: () => headers,
		getBodyData: () => JSON.parse(rawBody),
		// The trigger's own form, as n8n keeps it: Options is {} until an option is added.
		getNodeParameter: (name: string, fallback?: unknown) => ({ options: {}, ...parameters })[name] ?? fallback,
		getWorkflowStaticData: () => staticData,
		getResponseObject: () => res,
		helpers: { returnJsonArray: (data: IDataObject) => [{ json: data }] },
	} as unknown as IWebhookFunctions;

	return { result: await new PostSyncerTrigger().webhook.call(context), response };
}

function signedHeaders(secret: string): Record<string, string> {
	const id = '01q9aa9wn8k5r6t1n0xwdq7h3m';
	const timestamp = String(Math.floor(Date.now() / 1000));
	const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
	const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`, 'utf8').digest('base64');

	return { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` };
}

describe('n8n PostSyncer Trigger: only PostSyncer starts it', () => {
	it('refuses an unsigned request when no signing secret is saved', async () => {
		const { result, response } = await receive({ webhookId: 77 }, {});

		expect(response.code).toBe(401);
		expect(result).toEqual({ noWebhookResponse: true });
	});

	it('takes a request signed with the saved secret and refuses one signed with another', async () => {
		const saved = { webhookId: 78, webhookSecret: NEW_SECRET };

		expect((await receive(saved, signedHeaders(NEW_SECRET))).result.workflowData).toHaveLength(1);
		expect((await receive(saved, signedHeaders(SECRET))).response.code).toBe(401);
	});

	it('replaces a hook PostSyncer has for its address when it has no secret for it, and keeps the new secret', async () => {
		const staticData: IDataObject = {};
		const { context, requests } = hookContext(staticData, [{ id: 77, url: HOOK_URL, active: true }]);

		await activate(context);

		expect(staticData).toEqual({ webhookId: 78, webhookSecret: NEW_SECRET });
		expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
			`GET ${BASE_URL}/webhooks`,
			`DELETE ${BASE_URL}/webhooks/77`,
			`POST ${BASE_URL}/webhooks`,
		]);
		expect((await receive(staticData, {})).response.code).toBe(401);
		expect((await receive(staticData, signedHeaders(NEW_SECRET))).result.workflowData).toHaveLength(1);
	});

	it('replaces a hook it holds an older secret for', async () => {
		// The hook it made was removed in PostSyncer and another made for the same address.
		const staticData: IDataObject = { webhookId: 70, webhookSecret: SECRET };
		const { context, requests } = hookContext(staticData, [{ id: 77, url: HOOK_URL, active: true }]);

		await activate(context);

		expect(staticData).toEqual({ webhookId: 78, webhookSecret: NEW_SECRET });
		expect(requests.map((r) => r.method)).toEqual(['GET', 'DELETE', 'POST']);
	});

	it('keeps the hook it made and its secret when activated again', async () => {
		const staticData: IDataObject = { webhookId: 77, webhookSecret: SECRET };
		const { context, requests } = hookContext(staticData, [
			{ id: 60, url: 'https://n8n.example.com/webhook/another/webhook', active: true },
			{ id: 77, url: HOOK_URL, active: true },
		]);

		await activate(context);

		expect(staticData).toEqual({ webhookId: 77, webhookSecret: SECRET });
		expect(requests.map((r) => r.method)).toEqual(['GET']);
	});
});

describe('n8n PostSyncer Trigger: Verify Webhook Signature', () => {
	const properties = new PostSyncerTrigger().description.properties;

	it('is under Options, not at the top level, and is on by default', () => {
		expect(properties.map((p) => p.name)).not.toContain('verifySignature');

		const options = properties.find((p) => p.name === 'options');
		expect(options).toMatchObject({ type: 'collection', default: {} });
		expect(options?.options).toEqual([expect.objectContaining({ name: 'verifySignature', type: 'boolean', default: true })]);
	});

	it('every top-level field is required, a collection, or the Events selector (n8n non-required-fields-in-collection)', () => {
		const loose = properties.filter((p) => p.required !== true && p.type !== 'collection' && p.name !== 'events');
		expect(loose.map((p) => p.name)).toEqual([]);
	});

	it('checks signatures when Verify Webhook Signature is added and left on', async () => {
		const saved = { webhookId: 78, webhookSecret: NEW_SECRET };

		expect((await receive(saved, {}, { options: { verifySignature: true } })).response.code).toBe(401);
		expect((await receive(saved, signedHeaders(NEW_SECRET), { options: { verifySignature: true } })).result.workflowData).toHaveLength(1);
	});

	it('takes an unsigned request only when Verify Webhook Signature is added and turned off', async () => {
		const { result, response } = await receive({ webhookId: 77 }, {}, { options: { verifySignature: false } });

		expect(response.code).toBeUndefined();
		expect(result.workflowData).toHaveLength(1);
	});
});

// The webhook events PostSyncer documents, one `## type` section each. The file is in the
// PostSyncer monorepo only, so a copy of this package outside it skips the check.
const EVENTS_DOC = resolve(__dirname, '../../../api-docs/webhooks/events.mdx');

describe('n8n PostSyncer Trigger: the events it offers', () => {
	it.skipIf(!existsSync(EVENTS_DOC))('offers every event the API sends, except the manual test event', () => {
		const documented = [...readFileSync(EVENTS_DOC, 'utf8').matchAll(/^## ([a-z_]+\.[a-z_]+)$/gm)]
			.map((match) => match[1])
			.filter((type) => type !== 'webhook.test');
		const field = new PostSyncerTrigger().description.properties.find((p) => p.name === 'events');
		const offered = ((field?.options ?? []) as INodePropertyOptions[]).map((option) => String(option.value));

		expect(documented.length).toBeGreaterThan(0);
		expect([...offered].sort()).toEqual([...documented].sort());
	});
});
