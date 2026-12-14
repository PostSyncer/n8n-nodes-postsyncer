import type { IDataObject, IExecuteFunctions, INodeParameters, INodeProperties, INodeExecutionData } from 'n8n-workflow';
import { NodeApiError, NodeHelpers, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { PostSyncer } from '../nodes/PostSyncer/PostSyncer.node';

const BASE_URL = 'https://postsyncer.com/api/v1';
const description = new PostSyncer().description;
const properties = description.properties;

type Call = { method: string; url: string; qs?: IDataObject; body?: IDataObject; headers?: IDataObject };

/**
 * The node's parameters as n8n keeps them for a form filled in with `params`: only the
 * fields the form shows (n8n's own displayOptions rules), with their defaults.
 */
function formValues(params: IDataObject): IDataObject {
	return (NodeHelpers.getNodeParameters(properties, params as INodeParameters, true, false, null, description) ??
		{}) as IDataObject;
}

/** Whether n8n shows this top-level field for a form filled in with `params`. */
function isShown(property: INodeProperties, params: IDataObject): boolean {
	return NodeHelpers.displayParameter(formValues(params) as INodeParameters, property, null, description);
}

/**
 * Runs the node on one item, as n8n does: a parameter is only there when the form shows it,
 * and each request gets PostSyncer's answer from `respond`.
 */
async function run(
	params: IDataObject,
	respond: (call: Call) => unknown = () => ({}),
	{ continueOnFail = false }: { continueOnFail?: boolean } = {},
) {
	const calls: Call[] = [];
	const values = formValues(params);
	const context = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _item: number, fallback?: unknown) => {
			if (name in values) return values[name];
			if (fallback !== undefined) return fallback;
			throw new Error(`The node read "${name}", which the form doesn't show here`);
		},
		getCredentials: async () => ({ baseUrl: BASE_URL }),
		getNode: () => ({ name: 'PostSyncer', type: 'n8n-nodes-postsyncer.postSyncer', typeVersion: 1, parameters: {} }),
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async (_credential: string, request: Call) => {
				const call = {
					method: request.method,
					url: request.url.replace(BASE_URL, ''),
					qs: request.qs,
					body: request.body,
					headers: request.headers,
				};
				calls.push(call);
				return respond(call);
			},
		},
	} as unknown as IExecuteFunctions;

	const execute = () => new PostSyncer().execute.call(context);

	return { calls, execute };
}

const items = (output: INodeExecutionData[][]) => output[0].map((item) => item.json);

/** A page of posts or media as Laravel answers it: data, links and meta. */
function laravelPage(page: number, perPage: number, total: number) {
	const lastPage = Math.max(1, Math.ceil(total / perPage));
	const from = (page - 1) * perPage;
	const count = Math.max(0, Math.min(perPage, total - from));
	return {
		data: Array.from({ length: count }, (_, n) => ({ id: from + n + 1 })),
		links: { next: page < lastPage ? `${BASE_URL}/posts?page=${page + 1}` : null },
		meta: { current_page: page, last_page: lastPage, per_page: perPage, total },
	};
}

/** A page of comments as GET /comments answers it: data and pagination. */
function commentPage(page: number, perPage: number, total: number) {
	const from = (page - 1) * perPage;
	const count = Math.max(0, Math.min(perPage, total - from));
	return {
		data: Array.from({ length: count }, (_, n) => ({ id: from + n + 1 })),
		pagination: {
			current_page: page,
			last_page: Math.max(1, Math.ceil(total / perPage)),
			per_page: perPage,
			total,
			has_more_pages: from + count < total,
		},
	};
}

describe('Get Many pages for the user', () => {
	it('Post → Get Many with Return All follows every page and gives each post as an item', async () => {
		const { calls, execute } = await run({ resource: 'post', operation: 'getAll', returnAll: true }, (call) =>
			laravelPage(Number(call.qs?.page), Number(call.qs?.per_page), 250),
		);

		const posts = items(await execute());

		expect(calls.map((c) => [c.method, c.url, c.qs?.page, c.qs?.per_page])).toEqual([
			['GET', '/posts', 1, 100],
			['GET', '/posts', 2, 100],
			['GET', '/posts', 3, 100],
		]);
		expect(posts).toHaveLength(250);
		expect(posts[249]).toEqual({ id: 250 });
	});

	it('Post → Get Many with a Limit stops once it has that many', async () => {
		const { calls, execute } = await run({ resource: 'post', operation: 'getAll', returnAll: false, limit: 120 }, (call) =>
			laravelPage(Number(call.qs?.page), Number(call.qs?.per_page), 500),
		);

		expect(items(await execute())).toHaveLength(120);
		expect(calls).toHaveLength(2);
	});

	it('Post → Get Many sends the filters, the workspace among them, and no page fields of the user', async () => {
		const { calls, execute } = await run(
			{
				resource: 'post',
				operation: 'getAll',
				limit: 20,
				postFilters: { workspaceId: 12, status: 'SCHEDULED', search: '' },
			},
			(call) => laravelPage(Number(call.qs?.page), Number(call.qs?.per_page), 3),
		);

		await execute();

		expect(calls[0].qs).toEqual({ workspace_id: 12, status: 'SCHEDULED', page: 1, per_page: 20 });
		const filters = properties.find((p) => p.name === 'postFilters');
		expect(((filters?.options ?? []) as INodeProperties[]).map((o) => o.name)).not.toContain('page');
		expect(((filters?.options ?? []) as INodeProperties[]).map((o) => o.name)).not.toContain('per_page');
	});

	it('Media → Get Many with Return All follows every page', async () => {
		const { calls, execute } = await run(
			{ resource: 'media', operation: 'getAll', returnAll: true, filters: { workspaceId: 12 } },
			(call) => laravelPage(Number(call.qs?.page), Number(call.qs?.per_page), 130),
		);

		expect(items(await execute())).toHaveLength(130);
		expect(calls.map((c) => [c.url, c.qs])).toEqual([
			['/media', { workspace_id: 12, page: 1, per_page: 100 }],
			['/media', { workspace_id: 12, page: 2, per_page: 100 }],
		]);
	});

	it('Comment → Get Many with Return All follows has_more_pages', async () => {
		const { calls, execute } = await run({ resource: 'comment', operation: 'getAll', postId: 4182, returnAll: true }, (call) =>
			commentPage(Number(call.qs?.page), Number(call.qs?.per_page), 230),
		);

		expect(items(await execute())).toHaveLength(230);
		expect(calls.map((c) => c.qs)).toEqual([
			{ post_id: 4182, page: 1, per_page: 100 },
			{ post_id: 4182, page: 2, per_page: 100 },
			{ post_id: 4182, page: 3, per_page: 100 },
		]);
	});

	it('Comment → Get Many with a Limit asks for no more than it needs', async () => {
		const { calls, execute } = await run({ resource: 'comment', operation: 'getAll', postId: 4182, limit: 5 }, (call) =>
			commentPage(Number(call.qs?.page), Number(call.qs?.per_page), 230),
		);

		expect(items(await execute())).toHaveLength(5);
		expect(calls.map((c) => c.qs)).toEqual([{ post_id: 4182, page: 1, per_page: 5 }]);
	});

	it('Post, Media and Comment → Get Many show Limit only when Return All is off', () => {
		for (const resource of ['post', 'media', 'comment']) {
			const params = { resource, operation: 'getAll' };
			const returnAll = properties.find((p) => p.name === 'returnAll' && isShown(p, params));
			expect(returnAll, resource).toMatchObject({ type: 'boolean', default: false });
			expect(properties.some((p) => p.name === 'limit' && isShown(p, { ...params, returnAll: false })), resource).toBe(true);
			expect(properties.some((p) => p.name === 'limit' && isShown(p, { ...params, returnAll: true })), resource).toBe(false);
		}
	});

	it('Account → Get Many reads the workspace from Filters and gives each account as an item', async () => {
		const { calls, execute } = await run({ resource: 'account', operation: 'getAll', filters: { workspaceId: 12 } }, () => [
			{ id: 301, platform: 'instagram' },
			{ id: 302, platform: 'linkedin' },
		]);

		expect(items(await execute())).toEqual([
			{ id: 301, platform: 'instagram' },
			{ id: 302, platform: 'linkedin' },
		]);
		expect(calls).toEqual([{ method: 'GET', url: '/accounts', qs: { workspace_id: 12 }, body: undefined, headers: undefined }]);
	});
});

describe('Every operation', () => {
	const operations = properties
		.filter((p) => p.name === 'operation')
		.flatMap((p) =>
			(p.options as Array<{ value: string }>).map((o) => [String(p.displayOptions?.show?.resource?.[0]), o.value]),
		);

	it.each(operations)('%s → %s runs reading only fields its form shows', async (resource, operation) => {
		const { execute } = await run(
			{ resource, operation, workspaceId: 12, postId: 4182, mediaId: 9051, analyticsAccountId: 301, text: 'Hi', urls: 'https://x.test/a.jpg', commentContent: 'Hi' },
			(call) => (call.method === 'GET' ? { data: [], content: [{ text: 'Hi', media: [] }] } : {}),
		);

		await expect(execute()).resolves.toBeDefined();
	});
});

describe('Post ID', () => {
	it('shows on every operation that reads it, and on no other', () => {
		const shows = (resource: string, operation: string) => 'postId' in formValues({ resource, operation });

		for (const [resource, operation] of [
			['post', 'get'],
			['post', 'update'],
			['post', 'delete'],
			['post', 'retry'],
			['comment', 'create'],
			['comment', 'getAll'],
			['analytics', 'getPost'],
		]) {
			expect(shows(resource, operation), `${resource} → ${operation}`).toBe(true);
		}
		for (const [resource, operation] of [
			['post', 'create'],
			['post', 'getAll'],
			['analytics', 'getSummary'],
			['analytics', 'getAccount'],
		]) {
			expect(shows(resource, operation), `${resource} → ${operation}`).toBe(false);
		}
	});
});

describe('Optional fields are in a collection', () => {
	const shownAt = (params: IDataObject) => Object.keys(formValues(params));

	it('none of the fields n8n named is at the top level any more', () => {
		const forms: IDataObject[] = [
			{ resource: 'post', operation: 'getAll' },
			{ resource: 'media', operation: 'getAll' },
			{ resource: 'account', operation: 'getAll' },
			{ resource: 'media', operation: 'importUrl' },
			{ resource: 'comment', operation: 'create' },
			{ resource: 'analytics', operation: 'getSummary' },
			{ resource: 'analytics', operation: 'getAccount' },
		];
		for (const form of forms) {
			expect(shownAt(form), JSON.stringify(form)).not.toEqual(
				expect.arrayContaining([expect.stringMatching(/^(optionalWorkspaceId|folderId|parentCommentId|startDate|endDate)$/)]),
			);
		}
	});

	it('Post → Update has Post Text, Account Names or IDs and Media URLs or Library IDs in Update Fields', () => {
		const update = shownAt({ resource: 'post', operation: 'update' });
		expect(update).not.toContain('text');
		expect(update).not.toContain('accountIds');
		expect(update).not.toContain('mediaUrls');
		expect(update).not.toContain('additionalFields');

		const updateFields = properties.find((p) => p.name === 'updateFields' && isShown(p, { resource: 'post', operation: 'update' }));
		expect(updateFields?.type).toBe('collection');
		expect(((updateFields?.options ?? []) as INodeProperties[]).map((o) => o.name)).toEqual(
			expect.arrayContaining(['text', 'accountIds', 'mediaUrls']),
		);

		const create = shownAt({ resource: 'post', operation: 'create' });
		expect(create).toEqual(expect.arrayContaining(['text', 'accountIds', 'mediaUrls', 'additionalFields']));
	});

	it('Media → Import From URL sends the Folder ID from Additional Fields', async () => {
		const { calls, execute } = await run({
			resource: 'media',
			operation: 'importUrl',
			workspaceId: 12,
			urls: 'https://cdn.postsyncer.com/examples/latte-art.jpg',
			additionalFields: { folderId: 41 },
		});

		await execute();

		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: '/media/upload/url',
			body: { workspace_id: 12, urls: ['https://cdn.postsyncer.com/examples/latte-art.jpg'], folder_id: 41 },
		});
	});

	it('Comment → Create / Reply sends the Parent Comment ID from Additional Fields', async () => {
		const { calls, execute } = await run({
			resource: 'comment',
			operation: 'create',
			postId: 4182,
			commentContent: 'Thanks, see you Saturday!',
			additionalFields: { parentCommentId: 9001 },
		});

		await execute();

		expect(calls[0]).toMatchObject({
			method: 'POST',
			url: '/comments',
			body: { post_id: 4182, content: 'Thanks, see you Saturday!', parent_comment_id: 9001 },
		});
	});

	it('Analytics → Get Summary and Get Account Analytics send the dates from Options', async () => {
		const options = { startDate: '2030-03-01', endDate: '2030-03-31' };
		const summary = await run({ resource: 'analytics', operation: 'getSummary', options });
		const account = await run({ resource: 'analytics', operation: 'getAccount', analyticsAccountId: 301, options });

		await summary.execute();
		await account.execute();

		expect(summary.calls[0]).toMatchObject({ url: '/analytics', qs: { start_date: '2030-03-01', end_date: '2030-03-31' } });
		expect(account.calls[0]).toMatchObject({ url: '/analytics/accounts/301', qs: { start_date: '2030-03-01', end_date: '2030-03-31' } });
	});
});

describe('Post → Create needs text or media', () => {
	it('stops with a clear error, and sends nothing, when Post Text and Media URLs or Library IDs are both empty', async () => {
		const { calls, execute } = await run({
			resource: 'post',
			operation: 'create',
			workspaceId: 12,
			scheduleType: 'draft',
			text: '  ',
			mediaUrls: '',
		});

		const error = await execute().catch((e: unknown) => e);

		expect(error).toBeInstanceOf(NodeOperationError);
		expect((error as Error).message).toMatch(/Post Text.*Media URLs or Library IDs/);
		expect(calls).toEqual([]);
	});

	it('takes a post with media and no text', async () => {
		const { calls, execute } = await run({
			resource: 'post',
			operation: 'create',
			workspaceId: 12,
			scheduleType: 'draft',
			text: '',
			mediaUrls: '9051',
		});

		await execute();

		expect(calls[0]).toMatchObject({ method: 'POST', url: '/posts', body: { content: [{ media: [9051] }] } });
	});
});

describe('Post → Create: Post Content and required fields (n8n review of 1.1.4)', () => {
	const create = { resource: 'post', operation: 'create' };
	const shownAt = (params: IDataObject) => Object.keys(formValues(params));
	/** n8n's own check before a run: the fields it marks as missing on this form. */
	const missing = (params: IDataObject) => {
		const node = {
			id: '5b0c8f7e-2d41-4a9b-8e36-1f7a9c2d4e60',
			name: 'PostSyncer',
			type: 'n8n-nodes-postsyncer.postSyncer',
			typeVersion: 1,
			position: [0, 0] as [number, number],
			parameters: formValues({ ...create, ...params }) as INodeParameters,
		};
		return Object.keys(NodeHelpers.getNodeParametersIssues(properties, node, description)?.parameters ?? {});
	};

	it('Post Content is required and defaults to Text and Media, which shows Post Text and Media URLs or Library IDs', () => {
		expect(properties.find((p) => p.name === 'postContent')).toMatchObject({ type: 'options', required: true, default: 'textAndMedia' });
		expect(shownAt(create)).toEqual(expect.arrayContaining(['postContent', 'text', 'accountIds', 'mediaUrls']));
		expect(formValues(create).postContent).toBe('textAndMedia');
	});

	it('Text Only shows Post Text and not media; Media Only shows media and not Post Text', () => {
		const textOnly = shownAt({ ...create, postContent: 'text' });
		expect(textOnly).toContain('text');
		expect(textOnly).not.toContain('mediaUrls');

		const mediaOnly = shownAt({ ...create, postContent: 'media' });
		expect(mediaOnly).toContain('mediaUrls');
		expect(mediaOnly).not.toContain('text');
	});

	it('n8n marks each shown content field and the accounts as missing when empty', () => {
		const filled = { workspaceId: 12, accountIds: [301], text: 'Our spring menu starts today.', mediaUrls: '9051' };

		expect(missing({ ...filled, postContent: 'textAndMedia' })).toEqual([]);
		expect(missing({ ...filled, postContent: 'textAndMedia', mediaUrls: '' })).toEqual(['mediaUrls']);
		expect(missing({ ...filled, postContent: 'text', mediaUrls: '' })).toEqual([]);
		expect(missing({ ...filled, postContent: 'text', text: '' })).toEqual(['text']);
		expect(missing({ ...filled, postContent: 'media', text: '' })).toEqual([]);
		expect(missing({ ...filled, postContent: 'media', mediaUrls: '' })).toEqual(['mediaUrls']);
		expect(missing({ ...filled, accountIds: [] })).toEqual(['accountIds']);
	});

	it('Media Only sends no text, even when Post Text was filled in before', async () => {
		const { calls, execute } = await run({
			...create,
			workspaceId: 12,
			scheduleType: 'draft',
			postContent: 'media',
			text: 'Typed before switching to Media Only',
			accountIds: [301],
			mediaUrls: '9051',
		});

		await execute();

		expect((calls[0].body?.content as IDataObject[])[0]).toEqual({ media: [9051] });
	});

	it('Text Only sends no media, even when Media URLs or Library IDs was filled in before', async () => {
		const { calls, execute } = await run({
			...create,
			workspaceId: 12,
			scheduleType: 'draft',
			postContent: 'text',
			text: 'Our spring menu starts today.',
			accountIds: [301],
			mediaUrls: '9051',
		});

		await execute();

		expect((calls[0].body?.content as IDataObject[])[0]).toEqual({ text: 'Our spring menu starts today.' });
	});

	it('Text and Media still runs when an expression gives empty media, and sends the text', async () => {
		// n8n checks required fields on what the form holds (the expression), not on what it gives.
		const { calls, execute } = await run({
			...create,
			workspaceId: 12,
			scheduleType: 'draft',
			text: 'A new article without a picture',
			accountIds: [301],
			mediaUrls: '',
		});

		await execute();

		expect((calls[0].body?.content as IDataObject[])[0]).toEqual({ text: 'A new article without a picture' });
	});

	// The Post → Create nodes of our n8n templates as published (ai-video-veo, approved as 24730, and
	// blog-rss-to-social, 24902), saved before Post Content existed. They must keep their text and media.
	it.each([
		['ai-video-veo', "={{ $('Write video prompt and caption').first().json.output.caption }}", '={{ $json.video.url }}'],
		['blog-rss-to-social', '={{ $json.caption }}', '={{ $json.image }}'],
	])('a workflow saved before 1.1.5 (%s) keeps its Post Text and media', (_template, text, mediaUrls) => {
		const saved = { ...create, workspaceId: '', scheduleType: 'schedule', text, accountIds: [], mediaUrls };

		expect(formValues(saved)).toMatchObject({ postContent: 'textAndMedia', text, mediaUrls });
	});

	it('every top-level field is required, a collection, or a control n8n keeps at the top (non-required-fields-in-collection)', () => {
		const exempt = (p: INodeProperties) =>
			['resource', 'operation'].includes(p.name) ||
			['collection', 'fixedCollection', 'notice'].includes(p.type) ||
			(p.name === 'returnAll' && p.type === 'boolean') ||
			(p.name === 'limit' && p.type === 'number');
		const loose = properties.filter((p) => p.required !== true && !exempt(p));

		expect(loose.map((p) => p.name)).toEqual([]);
	});
});

describe('Post → Update changes only the fields set in Update Fields', () => {
	/** GET /posts/4182 as PostSyncer answers it. */
	const current = {
		id: 4182,
		content_version: 3,
		content: [
			{
				text: 'Our spring menu starts today.',
				media: [{ id: 9051, url: 'https://cdn.postsyncer.com/examples/latte-art.jpg' }],
				cover_image: null,
				is_first_comment: false,
				first_comment_delay: null,
			},
			{ text: 'Find us at 14 Mill Lane.', media: [], cover_image: null, is_first_comment: true, first_comment_delay: 5 },
		],
		platforms: [{ account_id: 301 }],
	};

	const update = async (updateFields: IDataObject) => {
		const { calls, execute } = await run(
			{ resource: 'post', operation: 'update', postId: 4182, workspaceId: 12, updateFields },
			(call) => (call.method === 'GET' ? current : { id: 4182 }),
		);
		await execute();
		expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['GET /posts/4182', 'PUT /posts/4182']);
		return calls[1].body as IDataObject;
	};

	it('has Schedule Type in Update Fields, not on the form, while Create keeps it on the form', () => {
		expect(isShown(properties.find((p) => p.name === 'scheduleType')!, { resource: 'post', operation: 'update' })).toBe(false);
		expect(properties.some((p) => p.name === 'scheduleType' && isShown(p, { resource: 'post', operation: 'create' }))).toBe(true);

		const updateFields = properties.find((p) => p.name === 'updateFields');
		expect(((updateFields?.options ?? []) as INodeProperties[]).map((o) => o.name)).toContain('scheduleType');
	});

	it('a new text keeps the media, the first comment, the accounts and the schedule', async () => {
		const body = await update({ text: 'The lavender oat latte is back.' });

		// No accounts and no schedule_type: PostSyncer keeps the post's own (a draft stays a draft).
		expect(body).toEqual({
			workspace_id: 12,
			content_version: 3,
			content: [
				{ text: 'The lavender oat latte is back.', media: [9051] },
				{ text: 'Find us at 14 Mill Lane.', media: [], is_first_comment: true, first_comment_delay: 5 },
			],
		});
	});

	it('new media keep the text', async () => {
		const body = await update({ mediaUrls: '9060, https://cdn.postsyncer.com/examples/pour-over.mp4' });

		expect((body.content as IDataObject[])[0]).toEqual({
			text: 'Our spring menu starts today.',
			media: [9060, 'https://cdn.postsyncer.com/examples/pour-over.mp4'],
		});
	});

	it('accounts set replace the post accounts', async () => {
		const body = await update({ accountIds: [301, 302] });

		expect(body.accounts).toEqual([{ id: 301 }, { id: 302 }]);
		expect((body.content as IDataObject[])[0].text).toBe('Our spring menu starts today.');
	});

	it('a Schedule Type set in Update Fields is sent', async () => {
		expect((await update({ scheduleType: 'draft' })).schedule_type).toBe('draft');

		const scheduled = await update({ scheduleType: 'schedule', scheduleDate: '2030-03-20', scheduleTime: '10:30' });
		expect(scheduled.schedule_type).toBe('schedule');
		expect(scheduled.schedule_for).toEqual({ date: '2030-03-20', time: '10:30' });
	});

	it('a new date and time with Schedule Type left out move the post and keep it as it is', async () => {
		const body = await update({ scheduleDate: '2030-03-20', scheduleTime: '10:30', scheduleTimezone: 'Europe/London' });

		expect(body.schedule_type).toBeUndefined();
		expect(body.schedule_for).toEqual({ date: '2030-03-20', time: '10:30', timezone: 'Europe/London' });
	});

	it('a new first comment replaces the old one and keeps its delay', async () => {
		const body = await update({ firstComment: 'Open 8 to 4 this weekend.' });

		expect(body.content).toEqual([
			{ text: 'Our spring menu starts today.', media: [9051] },
			{ text: 'Open 8 to 4 this weekend.', media: [], is_first_comment: true, first_comment_delay: 5 },
		]);
	});
});

describe('Account → Create Connect Link options', () => {
	it('sends only workspace_id and provider by default', async () => {
		const { calls, execute } = await run(
			{ resource: 'account', operation: 'createConnectLink', workspaceId: 12, provider: 'instagram' },
			() => ({ id: 55, url: 'https://app.postsyncer.com/connect/invite?token=abc' }),
		);

		await execute();
		expect(calls).toHaveLength(1);
		expect(calls[0].method).toBe('POST');
		expect(calls[0].url).toBe('/accounts/connect-links');
		expect(calls[0].body).toEqual({ workspace_id: 12, provider: 'instagram' });
	});

	it('forwards headless, redirect_url, callback_state and mastodon_instance when provided', async () => {
		const { calls, execute } = await run(
			{
				resource: 'account',
				operation: 'createConnectLink',
				workspaceId: 12,
				provider: 'mastodon',
				connectLinkOptions: {
					headless: true,
					redirectUrl: 'https://app.example.com/callback',
					callbackState: 'tenant_42_nonce',
					mastodonInstance: 'mastodon.social',
				},
			},
			() => ({ id: 56 }),
		);

		await execute();
		expect(calls[0].body).toEqual({
			workspace_id: 12,
			provider: 'mastodon',
			headless: true,
			redirect_url: 'https://app.example.com/callback',
			callback_state: 'tenant_42_nonce',
			mastodon_instance: 'mastodon.social',
		});
	});
});

describe('An error PostSyncer answers', () => {
	const node = { name: 'PostSyncer', type: 'n8n-nodes-postsyncer.postSyncer', typeVersion: 1, position: [0, 0], parameters: {} };
	const createPost = { resource: 'post', operation: 'create', workspaceId: 12, scheduleType: 'schedule', text: 'Hello' };
	const reason = 'Instagram requires media. Please upload some media to continue.';
	// What n8n's httpRequestWithAuthentication throws for a 422: a NodeApiError whose message is n8n's general text
	// for the status and whose description is PostSyncer's own message.
	const refuse = () => {
		throw new NodeApiError(node as never, Object.assign(new Error('Request failed with status code 422'), {
			isAxiosError: true,
			response: { status: 422, data: { message: reason, errors: { media: [reason] } } },
		}) as never);
	};

	it('with Continue (or an error output), the item carries PostSyncer\'s reason, not n8n\'s general text', async () => {
		const { execute } = await run(createPost, refuse, { continueOnFail: true });

		expect(items(await execute())).toEqual([{ error: reason }]);
	});

	it('the item has only keys n8n reads as an error item, so an error output still gets it', async () => {
		const { execute } = await run(createPost, refuse, { continueOnFail: true });

		// n8n's WorkflowExecute.handleNodeErrorOutput: an item is an error item when json.error is set and every key
		// is one of these. Any other key sends the refused post down Success.
		for (const item of items(await execute())) {
			expect(Object.keys(item).every((key) => ['error', 'message', 'details'].includes(key))).toBe(true);
		}
	});

	it('with Continue, an error with no API answer keeps its own message', async () => {
		const { execute } = await run(createPost, () => {
			throw new Error('connect ECONNREFUSED 127.0.0.1:443');
		}, { continueOnFail: true });

		expect(items(await execute())).toEqual([{ error: 'connect ECONNREFUSED 127.0.0.1:443' }]);
	});

	it('without Continue, the run still stops, with PostSyncer\'s reason in the error', async () => {
		const { execute } = await run(createPost, refuse);

		const error = await execute().catch((e: unknown) => e);

		expect(error).toBeInstanceOf(NodeApiError);
		expect((error as NodeApiError).description).toBe(reason);
	});
});
