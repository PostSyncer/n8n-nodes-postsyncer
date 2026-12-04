import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { buildCreatePostBody, parseMediaEntries } from './postBuilder';

async function apiRequest(
	ctx: IExecuteFunctions | ILoadOptionsFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body?: IDataObject,
	qs?: IDataObject,
	headers?: IDataObject,
): Promise<unknown> {
	const credentials = await ctx.getCredentials('postSyncerApi');
	const baseUrl = String(credentials.baseUrl || 'https://postsyncer.com/api/v1').replace(/\/+$/, '');

	return ctx.helpers.httpRequestWithAuthentication.call(ctx, 'postSyncerApi', {
		method,
		url: `${baseUrl}${endpoint}`,
		qs,
		body,
		headers,
		json: true,
	});
}

function parseIntList(raw: unknown): number[] {
	if (Array.isArray(raw)) {
		return raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
	}
	if (typeof raw === 'string') {
		return raw
			.split(/[,\s]+/)
			.map((v) => Number(v.trim()))
			.filter((n) => Number.isInteger(n) && n > 0);
	}
	return [];
}

export class PostSyncer implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PostSyncer',
		name: 'postSyncer',
		icon: {
			light: 'file:postsyncer.svg',
			dark: 'file:postsyncer.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Schedule, publish, manage media, reply to comments, and read analytics with PostSyncer',
		defaults: {
			name: 'PostSyncer',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [
			{
				name: 'postSyncerApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Account', value: 'account' },
					{ name: 'Analytics', value: 'analytics' },
					{ name: 'Comment', value: 'comment' },
					{ name: 'Media', value: 'media' },
					{ name: 'Post', value: 'post' },
					{ name: 'Workspace', value: 'workspace' },
				],
				default: 'post',
			},

			// ── Post operations ────────────────────────────────────────────
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['post'] } },
				options: [
					{ name: 'Create', value: 'create', action: 'Create a post', description: 'Create, schedule, or publish a social post' },
					{ name: 'Delete', value: 'delete', action: 'Delete a post', description: 'Delete a post by ID' },
					{ name: 'Get', value: 'get', action: 'Get a post', description: 'Get a post by ID' },
					{ name: 'Get Many', value: 'getAll', action: 'Get many posts', description: 'List posts with optional filters' },
					{ name: 'Retry', value: 'retry', action: 'Retry a failed post', description: 'Retry publishing a failed post' },
					{ name: 'Update', value: 'update', action: 'Update a post', description: 'Update an existing post' },
				],
				default: 'create',
			},

			// ── Media operations ───────────────────────────────────────────
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['media'] } },
				options: [
					{ name: 'Delete', value: 'delete', action: 'Delete a media item', description: 'Delete a media item by ID' },
					{ name: 'Get Many', value: 'getAll', action: 'Get many media', description: 'List files in the media library' },
					{ name: 'Import From URL', value: 'importUrl', action: 'Import media from links', description: 'Import images, videos, or documents from public URLs, Drive, Dropbox, or social links' },
				],
				default: 'importUrl',
			},

			// ── Account operations ─────────────────────────────────────────
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['account'] } },
				options: [
					{ name: 'Create Connect Link', value: 'createConnectLink', action: 'Create an account connect link', description: 'Generate a client link to connect a social account without logging in' },
					{ name: 'Get Many', value: 'getAll', action: 'Get many accounts', description: 'List connected social accounts' },
				],
				default: 'getAll',
			},

			// ── Workspace operations ───────────────────────────────────────
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['workspace'] } },
				options: [
					{ name: 'Get Many', value: 'getAll', action: 'Get many workspaces', description: 'List workspaces the API key can access' },
				],
				default: 'getAll',
			},

			// ── Comment operations ─────────────────────────────────────────
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['comment'] } },
				options: [
					{ name: 'Create / Reply', value: 'create', action: 'Create or reply to a comment', description: 'Add a team comment or reply to a social comment' },
					{ name: 'Get Many', value: 'getAll', action: 'Get many comments', description: 'List comments on a post' },
				],
				default: 'getAll',
			},

			// ── Analytics operations ───────────────────────────────────────
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['analytics'] } },
				options: [
					{ name: 'Get Account Analytics', value: 'getAccount', action: 'Get account analytics', description: 'Get analytics for a single social account' },
					{ name: 'Get Post Analytics', value: 'getPost', action: 'Get post analytics', description: 'Get analytics for a single published post' },
					{ name: 'Get Summary', value: 'getSummary', action: 'Get analytics summary', description: 'Get workspace analytics totals' },
				],
				default: 'getSummary',
			},

			// ── Shared Workspace Selector ──────────────────────────────────
			{
				displayName: 'Workspace Name or ID',
				name: 'workspaceId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getWorkspaces' },
				default: '',
				required: true,
				displayOptions: {
					show: {
						resource: ['post', 'media', 'account'],
						operation: ['create', 'update', 'importUrl', 'createConnectLink'],
					},
				},
				description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Workspace Name or ID',
				name: 'optionalWorkspaceId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getWorkspaces' },
				default: '',
				displayOptions: {
					show: {
						resource: ['post', 'media', 'account'],
						operation: ['getAll'],
					},
				},
				description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},

			// ── Post: Create / Update fields ───────────────────────────────
			{
				displayName: 'Post ID',
				name: 'postId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: {
					show: {
						resource: ['post', 'comment', 'analytics'],
						operation: ['get', 'update', 'delete', 'retry', 'create', 'getAll', 'getPost'],
					},
					hide: {
						resource: ['post'],
						operation: ['create', 'getAll'],
					},
				},
				description: 'ID of the PostSyncer post',
			},
			{
				displayName: 'Schedule Type',
				name: 'scheduleType',
				type: 'options',
				options: [
					{ name: 'Schedule (Time or Next Queue Slot)', value: 'schedule' },
					{ name: 'Publish Now', value: 'publish_now' },
					{ name: 'Save as Draft', value: 'draft' },
				],
				default: 'schedule',
				required: true,
				displayOptions: {
					show: { resource: ['post'], operation: ['create', 'update'] },
				},
			},
			{
				displayName: 'Post Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				displayOptions: {
					show: { resource: ['post'], operation: ['create', 'update'] },
				},
				description: 'Main text of the post (required unless media is attached)',
			},
			{
				displayName: 'Account Names or IDs',
				name: 'accountIds',
				type: 'multiOptions',
				typeOptions: {
					loadOptionsMethod: 'getAccounts',
					loadOptionsDependsOn: ['workspaceId'],
				},
				default: [],
				displayOptions: {
					show: { resource: ['post'], operation: ['create', 'update'] },
				},
				description: 'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Media URLs or Library IDs',
				name: 'mediaUrls',
				type: 'string',
				default: '',
				displayOptions: {
					show: { resource: ['post'], operation: ['create', 'update'] },
				},
				description: 'Comma- or newline-separated media library IDs or public https:// URLs (Dropbox and Google Drive share links supported)',
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: { resource: ['post'], operation: ['create', 'update'] },
				},
				options: [
					{
						displayName: 'Campaign ID',
						name: 'campaignId',
						type: 'number',
						default: 0,
						description: 'Optional campaign ID (paid plans)',
					},
					{
						displayName: 'First Comment',
						name: 'firstComment',
						type: 'string',
						typeOptions: { rows: 2 },
						default: '',
						description: 'Optional first comment posted after the post goes live',
					},
					{
						displayName: 'First Comment Delay (Minutes)',
						name: 'firstCommentDelay',
						type: 'number',
						typeOptions: { minValue: 0, maxValue: 10080 },
						default: 1,
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						description: 'Optional key (up to 128 chars) so retries return the original post instead of duplicating it',
					},
					{
						displayName: 'Label IDs (Comma-Separated)',
						name: 'labels',
						type: 'string',
						default: '',
						description: 'Optional comma-separated label IDs (paid plans)',
					},
					{
						displayName: 'Schedule Date (YYYY-MM-DD)',
						name: 'scheduleDate',
						type: 'string',
						default: '',
						placeholder: '2030-03-15',
						description: 'Date to publish in YYYY-MM-DD format. Leave blank with Schedule to use the next free queue slot.',
					},
					{
						displayName: 'Schedule Time (HH:MM 24h)',
						name: 'scheduleTime',
						type: 'string',
						default: '',
						placeholder: '09:00',
						description: '24-hour time (HH:MM) to publish',
					},
					{
						displayName: 'Schedule Timezone',
						name: 'scheduleTimezone',
						type: 'string',
						default: '',
						placeholder: 'America/New_York',
						description: 'IANA timezone for schedule date/time (defaults to workspace timezone)',
					},
					{
						displayName: 'Use Account Defaults',
						name: 'useAccountDefaults',
						type: 'boolean',
						default: true,
						description: 'Whether to apply each account’s saved post defaults',
					},
				],
			},

			// ── Post: List filters ─────────────────────────────────────────
			{
				displayName: 'Filters',
				name: 'postFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['post'], operation: ['getAll'] } },
				options: [
					{
						displayName: 'Page',
						name: 'page',
						type: 'number',
						typeOptions: { minValue: 1 },
						default: 1,
					},
					{
						displayName: 'Per Page',
						name: 'per_page',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 100 },
						default: 50,
					},
					{
						displayName: 'Provider',
						name: 'provider',
						type: 'string',
						default: '',
						placeholder: 'instagram,linkedin',
					},
					{
						displayName: 'Search',
						name: 'search',
						type: 'string',
						default: '',
					},
					{
						displayName: 'Status',
						name: 'status',
						type: 'string',
						default: '',
						placeholder: 'SCHEDULED,PUBLISHED',
						description: 'Comma-separated statuses (DRAFT, IN_QUEUE, SCHEDULED, PUBLISHED, FAILED, PENDING_APPROVAL, etc.)',
					},
				],
			},

			// ── Media fields ───────────────────────────────────────────────
			{
				displayName: 'URLs (Comma or Newline Separated)',
				name: 'urls',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				required: true,
				displayOptions: { show: { resource: ['media'], operation: ['importUrl'] } },
				description: 'Public file URLs, Google Drive/Dropbox share links, Unsplash URLs, or public social post links',
			},
			{
				displayName: 'Folder ID (Optional)',
				name: 'folderId',
				type: 'number',
				default: 0,
				displayOptions: { show: { resource: ['media'], operation: ['importUrl'] } },
			},
			{
				displayName: 'Media ID',
				name: 'mediaId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['media'], operation: ['delete'] } },
			},

			// ── Account: Connect Link & Filter ─────────────────────────────
			{
				displayName: 'Provider',
				name: 'provider',
				type: 'options',
				options: [
					{ name: 'Bluesky', value: 'bluesky' },
					{ name: 'Discord', value: 'discord' },
					{ name: 'Facebook', value: 'facebook' },
					{ name: 'Google Business Profile', value: 'google_business' },
					{ name: 'Instagram', value: 'instagram' },
					{ name: 'LinkedIn', value: 'linkedin' },
					{ name: 'Mastodon', value: 'mastodon' },
					{ name: 'Pinterest', value: 'pinterest' },
					{ name: 'Slack', value: 'slack' },
					{ name: 'Snapchat', value: 'snapchat' },
					{ name: 'Telegram', value: 'telegram' },
					{ name: 'Threads', value: 'threads' },
					{ name: 'TikTok', value: 'tiktok' },
					{ name: 'X (Twitter)', value: 'twitter' },
					{ name: 'YouTube', value: 'youtube' },
				],
				default: 'instagram',
				required: true,
				displayOptions: { show: { resource: ['account'], operation: ['createConnectLink'] } },
			},

			// ── Comment fields ─────────────────────────────────────────────
			{
				displayName: 'Comment Text',
				name: 'commentContent',
				type: 'string',
				typeOptions: { rows: 3 },
				default: '',
				required: true,
				displayOptions: { show: { resource: ['comment'], operation: ['create'] } },
			},
			{
				displayName: 'Parent Comment ID (For Social Replies)',
				name: 'parentCommentId',
				type: 'number',
				default: 0,
				displayOptions: { show: { resource: ['comment'], operation: ['create'] } },
				description: 'Set to reply to an existing social comment on its network. Leave 0 to add an internal team note.',
			},

			// ── Analytics fields ───────────────────────────────────────────
			{
				displayName: 'Account ID',
				name: 'analyticsAccountId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['analytics'], operation: ['getAccount'] } },
			},
			{
				displayName: 'Start Date (YYYY-MM-DD)',
				name: 'startDate',
				type: 'string',
				default: '',
				placeholder: '2030-03-01',
				displayOptions: { show: { resource: ['analytics'], operation: ['getSummary', 'getAccount'] } },
			},
			{
				displayName: 'End Date (YYYY-MM-DD)',
				name: 'endDate',
				type: 'string',
				default: '',
				placeholder: '2030-03-31',
				displayOptions: { show: { resource: ['analytics'], operation: ['getSummary', 'getAccount'] } },
			},
		],
	};

	methods = {
		loadOptions: {
			async getWorkspaces(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const workspaces = (await apiRequest(this, 'GET', '/workspaces')) as Array<{
					id: number;
					name: string;
				}>;
				if (!Array.isArray(workspaces)) return [];
				return workspaces.map((w) => ({
					name: `${w.name} (#${w.id})`,
					value: w.id,
				}));
			},

			async getAccounts(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const workspaceId = this.getCurrentNodeParameter('workspaceId');
				const qs: IDataObject = {};
				if (workspaceId) {
					qs.workspace_id = Number(workspaceId);
				}
				const accounts = (await apiRequest(this, 'GET', '/accounts', undefined, qs)) as Array<{
					id: number;
					platform: string;
					name?: string;
					username?: string;
				}>;
				if (!Array.isArray(accounts)) return [];
				return accounts.map((a) => ({
					name: `${a.name || a.username || `Account #${a.id}`} (${a.platform})`,
					value: a.id,
				}));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let response: unknown;

				if (resource === 'workspace' && operation === 'getAll') {
					response = await apiRequest(this, 'GET', '/workspaces');
				} else if (resource === 'account') {
					if (operation === 'getAll') {
						const workspaceId = this.getNodeParameter('optionalWorkspaceId', i, '') as string | number;
						const qs: IDataObject = {};
						if (workspaceId) qs.workspace_id = Number(workspaceId);
						response = await apiRequest(this, 'GET', '/accounts', undefined, qs);
					} else if (operation === 'createConnectLink') {
						const workspaceId = Number(this.getNodeParameter('workspaceId', i));
						const provider = this.getNodeParameter('provider', i) as string;
						response = await apiRequest(this, 'POST', '/accounts/connect-links', {
							workspace_id: workspaceId,
							provider,
						});
					}
				} else if (resource === 'post') {
					if (operation === 'create' || operation === 'update') {
						const workspaceId = Number(this.getNodeParameter('workspaceId', i));
						const scheduleType = this.getNodeParameter('scheduleType', i) as 'draft' | 'schedule' | 'publish_now';
						const text = this.getNodeParameter('text', i, '') as string;
						const accountIds = parseIntList(this.getNodeParameter('accountIds', i, []));
						const mediaRaw = this.getNodeParameter('mediaUrls', i, '') as string;
						const additional = this.getNodeParameter('additionalFields', i, {}) as IDataObject;

						const body = buildCreatePostBody({
							workspaceId,
							scheduleType,
							text,
							mediaItems: mediaRaw ? [mediaRaw] : [],
							accountIds,
							scheduleDate: (additional.scheduleDate as string) || undefined,
							scheduleTime: (additional.scheduleTime as string) || undefined,
							scheduleTimezone: (additional.scheduleTimezone as string) || undefined,
							firstComment: (additional.firstComment as string) || undefined,
							firstCommentDelay: additional.firstCommentDelay !== undefined ? Number(additional.firstCommentDelay) : undefined,
							useAccountDefaults: additional.useAccountDefaults as boolean | undefined,
							campaignId: additional.campaignId ? Number(additional.campaignId) : undefined,
							labels: parseIntList(additional.labels),
						});

						const headers: IDataObject = {};
						if (operation === 'create' && typeof additional.idempotencyKey === 'string' && additional.idempotencyKey.trim() !== '') {
							headers['Idempotency-Key'] = additional.idempotencyKey.trim();
						}

						if (operation === 'create') {
							response = await apiRequest(this, 'POST', '/posts', body as IDataObject, undefined, headers);
						} else {
							const postId = Number(this.getNodeParameter('postId', i));
							response = await apiRequest(this, 'PUT', `/posts/${postId}`, body as IDataObject);
						}
					} else if (operation === 'get') {
						const postId = Number(this.getNodeParameter('postId', i));
						response = await apiRequest(this, 'GET', `/posts/${postId}`);
					} else if (operation === 'getAll') {
						const workspaceId = this.getNodeParameter('optionalWorkspaceId', i, '') as string | number;
						const filters = this.getNodeParameter('postFilters', i, {}) as IDataObject;
						const qs: IDataObject = { ...filters };
						if (workspaceId) qs.workspace_id = Number(workspaceId);
						Object.keys(qs).forEach((k) => {
							if (qs[k] === '' || qs[k] === undefined) delete qs[k];
						});
						response = await apiRequest(this, 'GET', '/posts', undefined, qs);
					} else if (operation === 'delete') {
						const postId = Number(this.getNodeParameter('postId', i));
						response = await apiRequest(this, 'DELETE', `/posts/${postId}`);
					} else if (operation === 'retry') {
						const postId = Number(this.getNodeParameter('postId', i));
						response = await apiRequest(this, 'POST', `/posts/${postId}/retry`);
					}
				} else if (resource === 'media') {
					if (operation === 'importUrl') {
						const workspaceId = Number(this.getNodeParameter('workspaceId', i));
						const urlsRaw = this.getNodeParameter('urls', i) as string;
						const folderId = Number(this.getNodeParameter('folderId', i, 0));
						const urls = parseMediaEntries([urlsRaw]).map(String);
						const body: IDataObject = { workspace_id: workspaceId, urls };
						if (folderId > 0) body.folder_id = folderId;
						response = await apiRequest(this, 'POST', '/media/upload/url', body);
					} else if (operation === 'getAll') {
						const workspaceId = this.getNodeParameter('optionalWorkspaceId', i, '') as string | number;
						const qs: IDataObject = {};
						if (workspaceId) qs.workspace_id = Number(workspaceId);
						response = await apiRequest(this, 'GET', '/media', undefined, qs);
					} else if (operation === 'delete') {
						const mediaId = Number(this.getNodeParameter('mediaId', i));
						response = await apiRequest(this, 'DELETE', `/media/${mediaId}`);
					}
				} else if (resource === 'comment') {
					const postId = Number(this.getNodeParameter('postId', i));
					if (operation === 'getAll') {
						response = await apiRequest(this, 'GET', '/comments', undefined, { post_id: postId });
					} else if (operation === 'create') {
						const content = this.getNodeParameter('commentContent', i) as string;
						const parentCommentId = Number(this.getNodeParameter('parentCommentId', i, 0));
						const body: IDataObject = { post_id: postId, content };
						if (parentCommentId > 0) body.parent_comment_id = parentCommentId;
						response = await apiRequest(this, 'POST', '/comments', body);
					}
				} else if (resource === 'analytics') {
					const startDate = this.getNodeParameter('startDate', i, '') as string;
					const endDate = this.getNodeParameter('endDate', i, '') as string;
					const qs: IDataObject = {};
					if (startDate) qs.start_date = startDate;
					if (endDate) qs.end_date = endDate;

					if (operation === 'getSummary') {
						response = await apiRequest(this, 'GET', '/analytics', undefined, qs);
					} else if (operation === 'getPost') {
						const postId = Number(this.getNodeParameter('postId', i));
						response = await apiRequest(this, 'GET', `/analytics/posts/${postId}`);
					} else if (operation === 'getAccount') {
						const accountId = Number(this.getNodeParameter('analyticsAccountId', i));
						response = await apiRequest(this, 'GET', `/analytics/accounts/${accountId}`, undefined, qs);
					}
				} else {
					throw new NodeOperationError(this.getNode(), `Unsupported resource/operation: ${resource}/${operation}`, {
						itemIndex: i,
					});
				}

				if (Array.isArray(response)) {
					for (const entry of response) {
						returnData.push({ json: entry as IDataObject, pairedItem: { item: i } });
					}
				} else {
					returnData.push({ json: (response ?? { success: true }) as IDataObject, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: error instanceof Error ? error.message : String(error) },
						pairedItem: { item: i },
					});
					continue;
				}
				if (error instanceof NodeOperationError || error instanceof NodeApiError) {
					throw error;
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
