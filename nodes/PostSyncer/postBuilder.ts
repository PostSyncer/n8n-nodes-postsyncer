export interface PostPayloadInput {
	workspaceId: number;
	/** Left out on an update, the post keeps whether and when it goes out. */
	scheduleType?: 'draft' | 'schedule' | 'publish_now';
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

	if (input.scheduleType === 'schedule') {
		const scheduleFor = scheduleForOf(input);
		if (scheduleFor) body.schedule_for = scheduleFor;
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

/** `schedule_for` from the date, time and timezone, when both a date and a time are set. */
function scheduleForOf(input: PostPayloadInput): Record<string, unknown> | undefined {
	if (!input.scheduleDate || !input.scheduleTime) return undefined;

	const scheduleFor: Record<string, unknown> = {
		date: input.scheduleDate,
		time: input.scheduleTime,
	};
	if (input.scheduleTimezone && input.scheduleTimezone.trim() !== '') {
		scheduleFor.timezone = input.scheduleTimezone.trim();
	}
	return scheduleFor;
}

/** One part of a post as GET /api/v1/posts/{id} gives it. */
interface CurrentPostPart {
	text?: string | null;
	media?: Array<{ id?: number } | number | string> | null;
	is_first_comment?: boolean;
	first_comment_delay?: number | null;
}

/** What GET /api/v1/posts/{id} gives that an update needs. */
export interface CurrentPost {
	content?: CurrentPostPart[];
	content_version?: number | null;
}

/**
 * Builds a PUT /api/v1/posts/{id} body that changes only what `input` sets. PostSyncer
 * needs the whole `content` on every update, so the post's own parts are sent back with
 * the new text, media or first comment put in; every other field left out keeps what the
 * post has (accounts, labels, campaign). `content_version` makes PostSyncer refuse the
 * update, instead of overwriting, when someone changed the post after it was read.
 */
export function buildUpdatePostBody(current: CurrentPost, input: PostPayloadInput): Record<string, unknown> {
	const body = buildCreatePostBody({ ...input, text: undefined, mediaItems: undefined, firstComment: undefined });

	// With schedule_type left out, PostSyncer keeps the post as it is: scheduled at its time, or
	// a draft. A new date and time then move it and keep it so.
	if (input.scheduleType === undefined) {
		delete body.schedule_type;
		const scheduleFor = scheduleForOf(input);
		if (scheduleFor) body.schedule_for = scheduleFor;
	}

	const parts = (current.content ?? []).map((part) => {
		const out: Record<string, unknown> = {};
		if (typeof part.text === 'string') out.text = part.text;
		out.media = (part.media ?? []).map((item) => (typeof item === 'object' && item !== null ? item.id : item));
		if (part.is_first_comment) {
			out.is_first_comment = true;
			if (part.first_comment_delay !== null && part.first_comment_delay !== undefined) {
				out.first_comment_delay = part.first_comment_delay;
			}
		}
		return out;
	});

	let main = parts.find((part) => part.is_first_comment !== true);
	if (!main) {
		main = {};
		parts.unshift(main);
	}
	if (input.text !== undefined && input.text.trim() !== '') {
		main.text = input.text;
	}
	const media = parseMediaEntries(input.mediaItems ?? []);
	if (media.length > 0) {
		main.media = media;
	}

	const firstComment = parts.find((part) => part.is_first_comment === true);
	const newComment = input.firstComment?.trim() ?? '';
	if (newComment !== '') {
		if (firstComment) {
			firstComment.text = newComment;
			if (input.firstCommentDelay !== undefined) firstComment.first_comment_delay = input.firstCommentDelay;
		} else {
			const part: Record<string, unknown> = { text: newComment, is_first_comment: true };
			if (input.firstCommentDelay !== undefined) part.first_comment_delay = input.firstCommentDelay;
			parts.push(part);
		}
	} else if (firstComment && input.firstCommentDelay !== undefined) {
		firstComment.first_comment_delay = input.firstCommentDelay;
	}

	body.content = parts;
	if (typeof current.content_version === 'number') {
		body.content_version = current.content_version;
	}

	return body;
}
