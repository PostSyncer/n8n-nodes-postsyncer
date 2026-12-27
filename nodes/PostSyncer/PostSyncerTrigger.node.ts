import type {
	IDataObject,
	IHookFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { withPostSyncerReason } from './apiErrors';
import { verifyPostSyncerWebhookSignature } from './webhookSignature';

const WEBHOOK_EVENT_OPTIONS: INodePropertyOptions[] = [
	{ name: 'Post Published', value: 'post.published' },
	{ name: 'Post Partially Published', value: 'post.partially_published' },
	{ name: 'Post Failed', value: 'post.failed' },
	{ name: 'Post Account Published', value: 'post.account_published' },
	{ name: 'Post Account Failed', value: 'post.account_failed' },
	{ name: 'Post TikTok Inbox Live', value: 'post.tiktok_inbox_live' },
	{ name: 'Post Scheduled', value: 'post.scheduled' },
	{ name: 'Post Deleted', value: 'post.deleted' },
	{ name: 'Post Needs Media', value: 'post.needs_media' },
	{ name: 'Posts Bulk Removed', value: 'posts.bulk_removed' },
	{ name: 'Comment Received', value: 'comment.received' },
	{ name: 'Comment Mentioned', value: 'comment.mentioned' },
	{ name: 'Comment Moderated', value: 'comment.moderated' },
	{ name: 'Mention Received', value: 'mention.received' },
	{ name: 'Message Received', value: 'message.received' },
	{ name: 'Inbox Assigned', value: 'inbox.assigned' },
	{ name: 'Inbox Updated', value: 'inbox.updated' },
	{ name: 'Share Comment Received', value: 'share.comment_received' },
	{ name: 'Review Received (Google Business Profile)', value: 'review.received' },
	{ name: 'Approval Requested', value: 'approval.requested' },
	{ name: 'Approval Approved', value: 'approval.approved' },
	{ name: 'Approval Rejected', value: 'approval.rejected' },
	{ name: 'Approval Overridden', value: 'approval.overridden' },
	{ name: 'Approval Missed Time', value: 'approval.missed_time' },
	{ name: 'Approval Reminder', value: 'approval.reminder' },
	{ name: 'Approval Answer Taken Back', value: 'approval.answer_taken_back' },
	{ name: 'Account Connected', value: 'account.connected' },
	{ name: 'Account Disconnected', value: 'account.disconnected' },
	{ name: 'Account Needs Reconnect', value: 'account.needs_reconnect' },
	{ name: 'Account Expires Soon', value: 'account.expires_soon' },
	{ name: 'Account Paused', value: 'account.paused' },
	{ name: 'Account Posts To Put Back', value: 'account.posts_to_put_back' },
	{ name: 'Media Generated', value: 'media.generated' },
	{ name: 'Media Generation Failed', value: 'media.generation_failed' },
	{ name: 'Brand Learned', value: 'brand.learned' },
	{ name: 'Team Member Joined', value: 'team.member_joined' },
	{ name: 'Automation Paused', value: 'automation.paused' },
	{ name: 'Automation Stopped', value: 'automation.stopped' },
	{ name: 'Automation Email Collected', value: 'automation.email_collected' },
	{ name: 'Automation Alert', value: 'automation.alert' },
];

/** A request about the trigger's webhook. A refusal says PostSyncer's reason, which n8n shows when it can't publish. */
async function webhookRequest(ctx: IHookFunctions, options: IHttpRequestOptions): Promise<unknown> {
	try {
		return await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'postSyncerApi', { ...options, json: true });
	} catch (error) {
		throw withPostSyncerReason(ctx.getNode(), error);
	}
}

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
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Verify Webhook Signature',
						name: 'verifySignature',
						type: 'boolean',
						default: true,
						description: 'Whether to verify Standard Webhooks HMAC-SHA256 signatures using the signing secret returned when the webhook was registered',
					},
				],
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

				const hooks = (await webhookRequest(this, {
					method: 'GET',
					url: `${baseUrl}/webhooks`,
					qs: { workspace_id: workspaceId },
				})) as Array<{ id: number; url: string; active: boolean }>;

				if (!Array.isArray(hooks)) return false;
				const atThisAddress = hooks.filter((hook) => hook.url === webhookUrl && hook.active);

				// Only the hook this trigger made is kept: its secret came in PostSyncer's answer
				// when it was made, and PostSyncer never gives it again. Any other hook for this
				// address is replaced, so create() saves the new one's secret.
				const ours = atThisAddress.find((hook) => hook.id === Number(webhookData.webhookId));
				if (ours && typeof webhookData.webhookSecret === 'string' && webhookData.webhookSecret !== '') {
					return true;
				}

				for (const hook of atThisAddress) {
					await webhookRequest(this, { method: 'DELETE', url: `${baseUrl}/webhooks/${hook.id}` });
				}

				delete webhookData.webhookId;
				delete webhookData.webhookSecret;
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const webhookData = this.getWorkflowStaticData('node');
				const webhookUrl = this.getNodeWebhookUrl('default');
				const workspaceId = Number(this.getNodeParameter('workspaceId'));
				const events = this.getNodeParameter('events') as string[];
				const credentials = await this.getCredentials('postSyncerApi');
				const baseUrl = String(credentials.baseUrl || 'https://postsyncer.com/api/v1').replace(/\/+$/, '');

				const created = (await webhookRequest(this, {
					method: 'POST',
					url: `${baseUrl}/webhooks`,
					body: {
						workspace_id: workspaceId,
						name: `n8n (${this.getWorkflow().name || 'workflow'})`.slice(0, 100),
						url: webhookUrl,
						events,
					},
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

				await webhookRequest(this, { method: 'DELETE', url: `${baseUrl}/webhooks/${webhookData.webhookId}` });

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
		// Verify Webhook Signature is under Options and on until someone adds it and turns it off.
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const verify = options.verifySignature !== false;
		const webhookData = this.getWorkflowStaticData('node');

		if (verify) {
			const secret = typeof webhookData.webhookSecret === 'string' ? webhookData.webhookSecret : '';
			const rawBody =
				typeof (req as { rawBody?: Buffer | string }).rawBody === 'string'
					? ((req as { rawBody?: string }).rawBody as string)
					: Buffer.isBuffer((req as { rawBody?: Buffer }).rawBody)
						? ((req as { rawBody?: Buffer }).rawBody as Buffer).toString('utf8')
						: JSON.stringify(body);

			// With no secret saved there is nothing to check a signature against, so nothing is taken.
			const ok = verifyPostSyncerWebhookSignature({
				rawBody,
				secret,
				webhookId: String(headers['webhook-id'] ?? ''),
				webhookTimestamp: String(headers['webhook-timestamp'] ?? ''),
				webhookSignature: String(headers['webhook-signature'] ?? ''),
			});

			if (!ok) {
				const res = this.getResponseObject();
				res
					.status(401)
					.send(
						secret === ''
							? 'No PostSyncer signing secret is saved for this trigger. Unpublish the workflow and publish it again (on n8n 1.x, deactivate and activate it).'
							: 'Invalid PostSyncer webhook signature',
					);
				return { noWebhookResponse: true };
			}
		}

		return {
			workflowData: [this.helpers.returnJsonArray(body)],
		};
	}
}
