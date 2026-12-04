export interface PostPayloadInput {
	workspaceId: number;
	scheduleType: 'draft' | 'schedule' | 'publish_now';
	text?: string;
	mediaItems?: string[];
	firstComment?: string;
	firstCommentDelay?: number;
	accountIds?: number[];
	scheduleDate?: string;
	scheduleTime?: string;
	scheduleTimezone?: string;
	useAccountDefaults?: boolean;
	labels?: number[];
	campaignId?: number;
}

/**
 * Parses a comma- or newline-separated string of media IDs (numeric) or public URLs.
 */
export function parseMediaEntries(entries: string[]): Array<number | string> {
	return entries
		.flatMap((entry) => entry.split(/[\n,]+/))
		.map((part) => part.trim())
		.filter((part) => part.length > 0)
		.map((part) => (/^\d+$/.test(part) ? Number(part) : part));
}

/**
 * Builds a POST /api/v1/posts or PUT /api/v1/posts/{id} request body matching
 * PostSyncer's OpenAPI 3.0.3 schema.
 */
export function buildCreatePostBody(input: PostPayloadInput): Record<string, unknown> {
	const media = parseMediaEntries(input.mediaItems ?? []);

	const primaryThread: Record<string, unknown> = {};
	if (input.text !== undefined && input.text !== '') {
		primaryThread.text = input.text;
	}
	if (media.length > 0) {
		primaryThread.media = media;
	}

	const content: Array<Record<string, unknown>> = [primaryThread];

	if (input.firstComment && input.firstComment.trim() !== '') {
		const commentPart: Record<string, unknown> = {
			text: input.firstComment.trim(),
			is_first_comment: true,
		};
		if (input.firstCommentDelay !== undefined) {
			commentPart.first_comment_delay = input.firstCommentDelay;
		}
		content.push(commentPart);
	}

	const body: Record<string, unknown> = {
		workspace_id: input.workspaceId,
		schedule_type: input.scheduleType,
		content,
	};

	if (input.accountIds && input.accountIds.length > 0) {
		body.accounts = input.accountIds.map((id) => ({ id }));
	}

	if (input.scheduleType === 'schedule' && input.scheduleDate && input.scheduleTime) {
		const scheduleFor: Record<string, unknown> = {
			date: input.scheduleDate,
			time: input.scheduleTime,
		};
		if (input.scheduleTimezone && input.scheduleTimezone.trim() !== '') {
			scheduleFor.timezone = input.scheduleTimezone.trim();
		}
		body.schedule_for = scheduleFor;
	}

	if (input.useAccountDefaults === false) {
		body.use_account_defaults = false;
	}

	if (input.labels && input.labels.length > 0) {
		body.labels = input.labels;
	}

	if (input.campaignId && input.campaignId > 0) {
		body.campaign_id = input.campaignId;
	}

	return body;
}
