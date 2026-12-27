import type { INode, JsonObject } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

/**
 * Why PostSyncer refused a request, in its own words; null when the error isn't an answer from it. n8n's
 * NodeApiError has its general text for the status as the message ("Your request is invalid…") and PostSyncer's
 * own message as the description. Read by its fields, not `instanceof`, so it holds whichever copy of
 * n8n-workflow made the error.
 */
export function postSyncerReason(error: unknown): string | null {
	const { httpCode, description } = (error ?? {}) as { httpCode?: unknown; description?: unknown };
	const fromApi = typeof httpCode === 'string' && httpCode !== '' && typeof description === 'string';
	return (fromApi && (description as string).trim()) || null;
}

// The description n8n gives an answer with no message in it, such as an error page: the request library's words.
const NO_REASON = /^Request failed with status code \d+$/;

/**
 * The error to throw where n8n shows only its message, as when a workflow can't be published: for a request
 * PostSyncer refused (4xx), its reason as the message. Anything else is as n8n has it, whose general text says more:
 * PostSyncer was down or gave no reason, or the key is wrong (401: "Unauthenticated." against n8n's "check your
 * credentials"). A new error is made because n8n gives a NodeApiError back unchanged when it is wrapped in another.
 */
export function withPostSyncerReason(node: INode, error: unknown): NodeApiError {
	const reason = postSyncerReason(error);
	const httpCode = String((error as { httpCode?: unknown } | null)?.httpCode ?? '');
	const refused = httpCode.startsWith('4') && httpCode !== '401';
	if (reason === null || NO_REASON.test(reason) || !refused) return new NodeApiError(node, error as JsonObject);

	const refusal = new NodeApiError(node, { message: reason, httpCode }, { message: reason, httpCode });
	// Again: NodeApiError puts its own text in place of a message with an error code in it, even inside a word
	// (EPERM in a workspace named "KeeperMedia").
	refusal.message = reason;
	return refusal;
}
