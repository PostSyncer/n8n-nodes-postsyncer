import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
	Icon,
} from 'n8n-workflow';

export class PostSyncerApi implements ICredentialType {
	name = 'postSyncerApi';

	displayName = 'PostSyncer API';

	icon: Icon = {
		light: 'file:../nodes/PostSyncer/postsyncer.svg',
		dark: 'file:../nodes/PostSyncer/postsyncer.dark.svg',
	};

	documentationUrl = 'https://postsyncer.com/docs/essentials/authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: {
				password: true,
			},
			default: '',
			required: true,
			description:
				'Create an API key in PostSyncer under Settings → API. Grant the permissions for the resources your workflow uses (e.g. workspaces:read, accounts:read, posts:create, posts:schedule, posts:publish, media:create, webhooks:create).',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://postsyncer.com/api/v1',
			required: true,
			description: 'PostSyncer API v1 base URL. Leave the default unless using a staging environment.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
				Accept: 'application/json',
				// The released version, kept equal to package.json by test/credentials.test.ts: PostSyncer tells
				// this node's calls apart from n8n's plain HTTP Request node by it.
				'User-Agent': 'n8n-nodes-postsyncer/1.1.4',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl}}',
			url: '/workspaces',
			method: 'GET',
		},
	};
}
