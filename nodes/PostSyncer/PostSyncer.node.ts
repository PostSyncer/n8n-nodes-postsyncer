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
import { collectPages } from './paging';
import { buildCreatePostBody, buildUpdatePostBody, parseMediaEntries } from './postBuilder';
import type { CurrentPost, PostPayloadInput } from './postBuilder';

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

/**
 * The item a failed request gives with Continue (or an error output) on. For an answer from PostSyncer, n8n's
 * NodeApiError has its general text for the status as the message ("Your request is invalid…") and PostSyncer's
 * own message as the description, so the description is the reason a workflow can show. Read by its fields, not
 * `instanceof`, so it holds whichever copy of n8n-workflow made the error.
 *
 * The item has only `error`: n8n sends an item to the error output only when its keys are among error, message and
 * details (WorkflowExecute.handleNodeErrorOutput), so any other key would send a refused post down Success.
 */
function failedItem(error: unknown): IDataObject {
	const message = error instanceof Error ? error.message : String(error);
	const { httpCode, description } = (error ?? {}) as { httpCode?: unknown; description?: unknown };
	const fromApi = typeof httpCode === 'string' && httpCode !== '' && typeof description === 'string' && description.trim() !== '';
	return { error: fromApi ? (description as string).trim() : message };
}

/**
 * A Get Many list: every page with Return All on, else pages until Limit rows are in.
 * The node asks for the pages itself, so the user never sets a page or a page size.
 */
async function getMany(ctx: IExecuteFunctions, itemIndex: number, endpoint: string, qs: IDataObject): Promise<IDataObject[]> {
	const returnAll = ctx.getNodeParameter('returnAll', itemIndex, false) as boolean;
	const limit = returnAll ? undefined : (ctx.getNodeParameter('limit', itemIndex, 50) as number);

	return collectPages(
		(page, perPage) => apiRequest(ctx, 'GET', endpoint, undefined, { ...qs, page, per_page: perPage }),
		limit,
	);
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

			// ── Post: Create / Update fields ───────────────────────────────
			// One Post ID per resource: n8n hides a field when any one of its `hide` rules matches,
			// so a single field cannot show for Comment → Create and hide for Post → Create.
			{
				displayName: 'Post ID',
				name: 'postId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['post'], operation: ['get', 'update', 'delete', 'retry'] } },
				description: 'ID of the PostSyncer post',
			},
			{
				displayName: 'Post ID',
				name: 'postId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['comment'], operation: ['create', 'getAll'] } },
				description: 'ID of the PostSyncer post',
			},
			{
				displayName: 'Post ID',
				name: 'postId',
				type: 'number',
				default: 0,
				required: true,
				displayOptions: { show: { resource: ['analytics'], operation: ['getPost'] } },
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
					show: { resource: ['post'], operation: ['create'] },
				},
			},
			// A post needs text, media or both, so neither field can be required on its own.
			// Post Content says which the post has, and each field it shows is required.
			// Text and Media is the default: workflows saved before 1.1.5 have no Post Content,
			// and n8n drops a field the form hides, so any other default would lose their media.
			{
				displayName: 'Post Content',
				name: 'postContent',
				type: 'options',
				options: [
					{
						name: 'Text and Media',
						value: 'textAndMedia',
						description: 'Post Text with photos or videos',
					},
					{
						name: 'Text Only',
						value: 'text',
						description: 'Post Text with no media',
					},
					{
						name: 'Media Only',
						value: 'media',
						description: 'Photos or videos with no text',
					},
				],
				default: 'textAndMedia',
				required: true,
				displayOptions: {
					show: { resource: ['post'], operation: ['create'] },
				},
				description: 'Whether the post has text, media, or both',
			},
			{
				displayName: 'Post Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				required: true,
				displayOptions: {
					show: { resource: ['post'], operation: ['create'], postContent: ['textAndMedia', 'text'] },
				},
				description: 'Main text of the post',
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
				required: true,
				displayOptions: {
					show: { resource: ['post'], operation: ['create'] },
				},
				description: 'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Media URLs or Library IDs',
				name: 'mediaUrls',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: { resource: ['post'], operation: ['create'], postContent: ['textAndMedia', 'media'] },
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
					show: { resource: ['post'], operation: ['create'] },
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
			{
				displayName: 'Update Fields',
				name: 'updateFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: {
					show: { resource: ['post'], operation: ['update'] },
				},
				options: [
					{
						displayName: 'Account Names or IDs',
						name: 'accountIds',
						type: 'multiOptions',
						typeOptions: {
							loadOptionsMethod: 'getAccounts',
							loadOptionsDependsOn: ['workspaceId'],
						},
						default: [],
						description: 'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
					},
					{
						displayName: 'Campaign ID',
						name: 'campaignId',
						type: 'number',
						default: 0,
						description: 'Campaign ID (paid plans)',
					},
					{
						displayName: 'First Comment',
						name: 'firstComment',
						type: 'string',
						typeOptions: { rows: 2 },
						default: '',
						description: 'Replaces the post’s first comment, or adds one',
					},
					{
						displayName: 'First Comment Delay (Minutes)',
						name: 'firstCommentDelay',
						type: 'number',
						typeOptions: { minValue: 0, maxValue: 10080 },
						default: 1,
					},
					{
						displayName: 'Label IDs (Comma-Separated)',
						name: 'labels',
						type: 'string',
						default: '',
						description: 'Comma-separated label IDs (paid plans)',
					},
					{
						displayName: 'Media URLs or Library IDs',
						name: 'mediaUrls',
						type: 'string',
						default: '',
						description: 'Replaces the post’s media. Comma- or newline-separated media library IDs or public https:// URLs (Dropbox and Google Drive share links supported).',
					},
					{
						displayName: 'Post Text',
						name: 'text',
						type: 'string',
						typeOptions: { rows: 4 },
						default: '',
						description: 'Replaces the post’s main text',
					},
					{
						displayName: 'Schedule Date (YYYY-MM-DD)',
						name: 'scheduleDate',
						type: 'string',
						default: '',
						placeholder: '2030-03-15',
						description: 'New date to publish, in YYYY-MM-DD format, with Schedule Time. With Schedule Type left out, the post moves to this time and stays scheduled, or stays a draft.',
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
						displayName: 'Schedule Type',
						name: 'scheduleType',
						type: 'options',
						options: [
							{ name: 'Schedule (Time or Next Queue Slot)', value: 'schedule' },
							{ name: 'Publish Now', value: 'publish_now' },
							{ name: 'Save as Draft', value: 'draft' },
						],
						default: 'schedule',
						description: 'Changes whether and when the post goes out. Leave it out to keep that as it is: a scheduled post keeps its time and a draft stays a draft.',
					},
					{
						displayName: 'Use Account Defaults',
						name: 'useAccountDefaults',
						type: 'boolean',
						default: true,
						description: 'Whether to apply the saved post defaults of each account new to the post',
					},
				],
			},

			// ── Get Many: paging ───────────────────────────────────────────
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				displayOptions: { show: { resource: ['post', 'media', 'comment'], operation: ['getAll'] } },
				description: 'Whether to return all results or only up to a given limit',
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				displayOptions: {
					show: { resource: ['post', 'media', 'comment'], operation: ['getAll'], returnAll: [false] },
				},
				description: 'Max number of results to return',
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
					{
						displayName: 'Workspace Name or ID',
						name: 'workspaceId',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getWorkspaces' },
						default: '',
						description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
					},
				],
			},

			// ── Media and Account: List filters ────────────────────────────
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['media', 'account'], operation: ['getAll'] } },
				options: [
					{
						displayName: 'Workspace Name or ID',
						name: 'workspaceId',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getWorkspaces' },
						default: '',
						description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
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
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['media'], operation: ['importUrl'] } },
				options: [
					{
						displayName: 'Folder ID',
						name: 'folderId',
						type: 'number',
						default: 0,
						description: 'Media library folder to put the files in',
					},
				],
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
			{
				displayName: 'Additional Fields',
				name: 'connectLinkOptions',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['account'], operation: ['createConnectLink'] } },
				options: [
					{
						displayName: 'Callback State',
						name: 'callbackState',
						type: 'string',
						default: '',
						description: 'Opaque correlation token echoed back in the redirect query (?state=...) and account.connected webhook payload',
					},
					{
						displayName: 'Headless OAuth Redirect',
						name: 'headless',
						type: 'boolean',
						default: false,
						displayOptions: { hide: { '/provider': ['bluesky', 'telegram'] } },
						description: 'Whether to skip the hosted landing page and jump straight to the social network OAuth screen (OAuth networks only)',
					},
					{
						displayName: 'Mastodon Server',
						name: 'mastodonInstance',
						type: 'string',
						default: '',
						description: 'Required when Provider is Mastodon, e.g. mastodon.social',
					},
					{
						displayName: 'Redirect URL',
						name: 'redirectUrl',
						type: 'string',
						default: '',
						description: 'Optional HTTPS URL where the user returns after connecting or cancelling',
					},
				],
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
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['comment'], operation: ['create'] } },
				options: [
					{
						displayName: 'Parent Comment ID (For Social Replies)',
						name: 'parentCommentId',
						type: 'number',
						default: 0,
						description: 'Set to reply to an existing social comment on its network. Leave it out to add an internal team note.',
					},
				],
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
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: { show: { resource: ['analytics'], operation: ['getSummary', 'getAccount'] } },
				options: [
					{
						displayName: 'End Date (YYYY-MM-DD)',
						name: 'endDate',
						type: 'string',
						default: '',
						placeholder: '2030-03-31',
					},
					{
						displayName: 'Start Date (YYYY-MM-DD)',
						name: 'startDate',
						type: 'string',
						default: '',
						placeholder: '2030-03-01',
					},
				],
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
						// GET /accounts always answers with every account, so there is no paging here.
						const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
						const qs: IDataObject = {};
						if (filters.workspaceId) qs.workspace_id = Number(filters.workspaceId);
						response = await apiRequest(this, 'GET', '/accounts', undefined, qs);
					} else if (operation === 'createConnectLink') {
						const workspaceId = Number(this.getNodeParameter('workspaceId', i));
						const provider = this.getNodeParameter('provider', i) as string;
						const opts = this.getNodeParameter('connectLinkOptions', i, {}) as IDataObject;
						const body: IDataObject = {
							workspace_id: workspaceId,
							provider,
						};
						if (opts.headless === true && provider !== 'bluesky' && provider !== 'telegram') {
							body.headless = true;
						}
						if (typeof opts.redirectUrl === 'string' && opts.redirectUrl.trim() !== '') {
							body.redirect_url = opts.redirectUrl.trim();
						}
						if (typeof opts.callbackState === 'string' && opts.callbackState.trim() !== '') {
							body.callback_state = opts.callbackState.trim();
						}
						if (typeof opts.mastodonInstance === 'string' && opts.mastodonInstance.trim() !== '') {
							body.mastodon_instance = opts.mastodonInstance.trim();
						}
						response = await apiRequest(this, 'POST', '/accounts/connect-links', body);
					}
				} else if (resource === 'post') {
					if (operation === 'create' || operation === 'update') {
						const workspaceId = Number(this.getNodeParameter('workspaceId', i));
						// Create has its main fields on the form and the rest in Additional Fields;
						// Update has every change in Update Fields, and what is left out stays as it is.
						const fields =
							operation === 'create'
								? {
										scheduleType: this.getNodeParameter('scheduleType', i) as string,
										text: this.getNodeParameter('text', i, '') as string,
										accountIds: this.getNodeParameter('accountIds', i, []),
										mediaUrls: this.getNodeParameter('mediaUrls', i, '') as string,
										...(this.getNodeParameter('additionalFields', i, {}) as IDataObject),
									}
								: (this.getNodeParameter('updateFields', i, {}) as IDataObject);

						const mediaRaw = typeof fields.mediaUrls === 'string' ? fields.mediaUrls : '';
						const input: PostPayloadInput = {
							workspaceId,
							scheduleType: (fields.scheduleType as PostPayloadInput['scheduleType']) || undefined,
							text: typeof fields.text === 'string' ? fields.text : undefined,
							mediaItems: mediaRaw ? [mediaRaw] : [],
							accountIds: parseIntList(fields.accountIds),
							scheduleDate: (fields.scheduleDate as string) || undefined,
							scheduleTime: (fields.scheduleTime as string) || undefined,
							scheduleTimezone: (fields.scheduleTimezone as string) || undefined,
							firstComment: (fields.firstComment as string) || undefined,
							firstCommentDelay: fields.firstCommentDelay !== undefined ? Number(fields.firstCommentDelay) : undefined,
							useAccountDefaults: fields.useAccountDefaults as boolean | undefined,
							campaignId: fields.campaignId ? Number(fields.campaignId) : undefined,
							labels: parseIntList(fields.labels),
						};

						if (operation === 'create') {
							if ((input.text ?? '').trim() === '' && parseMediaEntries([mediaRaw]).length === 0) {
								throw new NodeOperationError(this.getNode(), 'Post Text and Media URLs or Library IDs are both empty', {
									itemIndex: i,
									description: 'A post needs text, media, or both. Fill in Post Text or Media URLs or Library IDs.',
								});
							}

							const headers: IDataObject = {};
							if (typeof fields.idempotencyKey === 'string' && fields.idempotencyKey.trim() !== '') {
								headers['Idempotency-Key'] = fields.idempotencyKey.trim();
							}
							response = await apiRequest(this, 'POST', '/posts', buildCreatePostBody(input) as IDataObject, undefined, headers);
						} else {
							// PostSyncer needs the whole content on an update, so the post is read first
							// and only the fields set here are changed in it.
							const postId = Number(this.getNodeParameter('postId', i));
							const current = (await apiRequest(this, 'GET', `/posts/${postId}`)) as CurrentPost;
							response = await apiRequest(this, 'PUT', `/posts/${postId}`, buildUpdatePostBody(current, input) as IDataObject);
						}
					} else if (operation === 'get') {
						const postId = Number(this.getNodeParameter('postId', i));
						response = await apiRequest(this, 'GET', `/posts/${postId}`);
					} else if (operation === 'getAll') {
						const filters = this.getNodeParameter('postFilters', i, {}) as IDataObject;
						const qs: IDataObject = {};
						for (const [key, value] of Object.entries(filters)) {
							if (value === '' || value === undefined || value === null) continue;
							if (key === 'workspaceId') qs.workspace_id = Number(value);
							else qs[key] = value;
						}
						response = await getMany(this, i, '/posts', qs);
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
						const additional = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
						const folderId = Number(additional.folderId ?? 0);
						const urls = parseMediaEntries([urlsRaw]).map(String);
						const body: IDataObject = { workspace_id: workspaceId, urls };
						if (folderId > 0) body.folder_id = folderId;
						response = await apiRequest(this, 'POST', '/media/upload/url', body);
					} else if (operation === 'getAll') {
						const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
						const qs: IDataObject = {};
						if (filters.workspaceId) qs.workspace_id = Number(filters.workspaceId);
						response = await getMany(this, i, '/media', qs);
					} else if (operation === 'delete') {
						const mediaId = Number(this.getNodeParameter('mediaId', i));
						response = await apiRequest(this, 'DELETE', `/media/${mediaId}`);
					}
				} else if (resource === 'comment') {
					const postId = Number(this.getNodeParameter('postId', i));
					if (operation === 'getAll') {
						response = await getMany(this, i, '/comments', { post_id: postId });
					} else if (operation === 'create') {
						const content = this.getNodeParameter('commentContent', i) as string;
						const additional = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
						const parentCommentId = Number(additional.parentCommentId ?? 0);
						const body: IDataObject = { post_id: postId, content };
						if (parentCommentId > 0) body.parent_comment_id = parentCommentId;
						response = await apiRequest(this, 'POST', '/comments', body);
					}
				} else if (resource === 'analytics') {
					const qs: IDataObject = {};
					if (operation === 'getSummary' || operation === 'getAccount') {
						const options = this.getNodeParameter('options', i, {}) as IDataObject;
						if (options.startDate) qs.start_date = options.startDate;
						if (options.endDate) qs.end_date = options.endDate;
					}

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
					returnData.push({ json: failedItem(error), pairedItem: { item: i } });
					continue;
				}
				// The node's own errors (like an empty post) keep their message; the rest came from the API.
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error, { itemIndex: i });
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
