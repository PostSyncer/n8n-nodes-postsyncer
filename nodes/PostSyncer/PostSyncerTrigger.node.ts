import type {
	IDataObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes } from 'n8n-workflow';
import { verifyPostSyncerWebhookSignature } from './webhookSignature';

const WEBHOOK_EVENT_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Post Published', value: 'post.published' },
	{ name: 'Post Partially Published', value: 'post.partially_published' },
	{ name: 'Post Failed', value: 'post.failed' },
	{ name: 'Post Account Published', value: 'post.account_published' },
	{ name: 'Post Account Failed', value: 'post.account_failed' },
	{ name: 'Post Scheduled', value: 'post.scheduled' },
	{ name: 'Post Deleted', value: 'post.deleted' },
	{ name: 'Post Needs Media', value: 'post.needs_media' },
	{ name: 'Comment Received', value: 'comment.received' },
	{ name: 'Comment Mentioned', value: 'comment.mentioned' },
	{ name: 'Review Received (Google Business)', value: 'review.received' },
	{ name: 'Approval Requested', value: 'approval.requested' },
	{ name: 'Approval Approved', value: 'approval.approved' },
	{ name: 'Approval Rejected', value: 'approval.rejected' },
	{ name: 'Account Connected', value: 'account.connected' },
	{ name: 'Account Disconnected', value: 'account.disconnected' },
	{ name: 'Account Needs Reconnect', value: 'account.needs_reconnect' },
	{ name: 'Media Generated', value: 'media.generated' },
	{ name: 'Media Generation Failed', value: 'media.generation_failed' },
];

export class PostSyncerTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PostSyncer Trigger',
		name: 'postSyncerTrigger',
		icon: {
			light: 'file:postsyncer.svg',
			dark: 'file:postsyncer.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts a workflow when PostSyncer sends a signed webhook event',
		defaults: {
			name: 'PostSyncer Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'postSyncerApi',
				required: true,
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName: 'Workspace Name or ID',
				name: 'workspaceId',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getWorkspaces' },
				default: '',
				required: true,
				description: 'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: WEBHOOK_EVENT_OPTIONS,
				default: ['post.published'],
				required: true,
				description: 'PostSyncer events that trigger this workflow',
			},
			{
				displayName: 'Verify Webhook Signature',
				name: 'verifySignature',
				type: 'boolean',
				default: true,
				description: 'Whether to verify Standard Webhooks HMAC-SHA256 signatures using the signing secret returned when the webhook was registered',
			},
		],
	};

	methods = {
		loadOptions: {
			async getWorkspaces(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const credentials = await this.getCredentials('postSyncerApi');
				const baseUrl = String(credentials.baseUrl || 'https://postsyncer.com/api/v1').replace(/\/+$/, '');
				const workspaces = (await this.helpers.httpRequestWithAuthentication.call(this, 'postSyncerApi', {
					method: 'GET',
					url: `${baseUrl}/workspaces`,
					json: true,
				})) as Array<{ id: number; name: string }>;
				if (!Array.isArray(workspaces)) return [];
				return workspaces.map((w) => ({
					name: `${w.name} (#${w.id})`,
					value: w.id,
				}));
			},
		},
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const webhookData = this.getWorkflowStaticData('node');
				const webhookUrl = this.getNodeWebhookUrl('default');
				const workspaceId = Number(this.getNodeParameter('workspaceId'));
				const credentials = await this.getCredentials('postSyncerApi');
				const baseUrl = String(credentials.baseUrl || 'https://postsyncer.com/api/v1').replace(/\/+$/, '');

				const hooks = (await this.helpers.httpRequestWithAuthentication.call(this, 'postSyncerApi', {
					method: 'GET',
					url: `${baseUrl}/webhooks`,
					qs: { workspace_id: workspaceId },
					json: true,
				})) as Array<{ id: number; url: string; active: boolean }>;

				if (!Array.isArray(hooks)) return false;
				const existing = hooks.find((hook) => hook.url === webhookUrl && hook.active);
				if (existing) {
					webhookData.webhookId = existing.id;
					return true;
				}
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const webhookData = this.getWorkflowStaticData('node');
				const webhookUrl = this.getNodeWebhookUrl('default');
				const workspaceId = Number(this.getNodeParameter('workspaceId'));
				const events = this.getNodeParameter('events') as string[];
				const credentials = await this.getCredentials('postSyncerApi');
				const baseUrl = String(credentials.baseUrl || 'https://postsyncer.com/api/v1').replace(/\/+$/, '');

				const created = (await this.helpers.httpRequestWithAuthentication.call(this, 'postSyncerApi', {
					method: 'POST',
					url: `${baseUrl}/webhooks`,
					body: {
						workspace_id: workspaceId,
						name: `n8n (${this.getWorkflow().name || 'workflow'})`.slice(0, 100),
						url: webhookUrl,
						events,
					},
					json: true,
				})) as { id?: number; secret?: string };

				if (!created?.id) return false;
				webhookData.webhookId = created.id;
				if (created.secret) {
					webhookData.webhookSecret = created.secret;
				}
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const webhookData = this.getWorkflowStaticData('node');
				if (!webhookData.webhookId) return true;
				const credentials = await this.getCredentials('postSyncerApi');
				const baseUrl = String(credentials.baseUrl || 'https://postsyncer.com/api/v1').replace(/\/+$/, '');

				try {
					await this.helpers.httpRequestWithAuthentication.call(this, 'postSyncerApi', {
						method: 'DELETE',
						url: `${baseUrl}/webhooks/${webhookData.webhookId}`,
						json: true,
					});
				} catch (error) {
					throw new NodeApiError(this.getNode(), error as JsonObject);
				}

				delete webhookData.webhookId;
				delete webhookData.webhookSecret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const headers = this.getHeaderData() as Record<string, string | undefined>;
		const body = this.getBodyData() as IDataObject;
		const verify = this.getNodeParameter('verifySignature', true) as boolean;
		const webhookData = this.getWorkflowStaticData('node');

		if (verify && typeof webhookData.webhookSecret === 'string' && webhookData.webhookSecret !== '') {
			const rawBody =
				typeof (req as { rawBody?: Buffer | string }).rawBody === 'string'
					? ((req as { rawBody?: string }).rawBody as string)
					: Buffer.isBuffer((req as { rawBody?: Buffer }).rawBody)
						? ((req as { rawBody?: Buffer }).rawBody as Buffer).toString('utf8')
						: JSON.stringify(body);

			const ok = verifyPostSyncerWebhookSignature({
				rawBody,
				secret: webhookData.webhookSecret,
				webhookId: String(headers['webhook-id'] ?? ''),
				webhookTimestamp: String(headers['webhook-timestamp'] ?? ''),
				webhookSignature: String(headers['webhook-signature'] ?? ''),
			});

			if (!ok) {
				const res = this.getResponseObject();
				res.status(401).send('Invalid PostSyncer webhook signature');
				return { noWebhookResponse: true };
			}
		}

		return {
			workflowData: [this.helpers.returnJsonArray(body)],
		};
	}
}
