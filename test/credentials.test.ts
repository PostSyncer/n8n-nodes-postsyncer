import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { PostSyncerApi } from '../credentials/PostSyncerApi.credentials';

const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { name: string; version: string };

describe('PostSyncer API credential', () => {
	// PostSyncer's ClientAttributionService reads this header to tell the node's calls apart from
	// n8n's plain HTTP Request node, and PostHog keeps it raw, so the version must be the one on npm.
	it('names the node and its released version in the User-Agent', () => {
		const headers = new PostSyncerApi().authenticate.properties.headers as Record<string, string>;

		expect(headers['User-Agent']).toBe(`${pkg.name}/${pkg.version}`);
	});
});
