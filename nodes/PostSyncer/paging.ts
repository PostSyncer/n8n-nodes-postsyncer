import type { IDataObject } from 'n8n-workflow';

/** The most a PostSyncer list endpoint gives in one page. */
export const MAX_PER_PAGE = 100;

/**
 * Reads a PostSyncer list page by page and gives its rows: every row when `limit` is
 * undefined (Return All), else the first `limit` rows, asking for no more than it needs.
 *
 * Two page shapes are read: `{ data, meta: { current_page, last_page } }` (posts, media)
 * and `{ data, pagination: { has_more_pages } }` (comments).
 */
export async function collectPages(
	fetchPage: (page: number, perPage: number) => Promise<unknown>,
	limit?: number,
): Promise<IDataObject[]> {
	const rows: IDataObject[] = [];
	const perPage = limit === undefined ? MAX_PER_PAGE : Math.max(1, Math.min(limit, MAX_PER_PAGE));

	for (let page = 1; ; page++) {
		const response = await fetchPage(page, perPage);
		const pageRows = rowsOf(response);
		rows.push(...pageRows);

		if (limit !== undefined && rows.length >= limit) return rows.slice(0, limit);
		if (pageRows.length === 0 || !hasMorePages(response, page)) return rows;
	}
}

function rowsOf(response: unknown): IDataObject[] {
	if (Array.isArray(response)) return response as IDataObject[];
	const data = (response as IDataObject | null)?.data;
	return Array.isArray(data) ? (data as IDataObject[]) : [];
}

function hasMorePages(response: unknown, page: number): boolean {
	if (!response || typeof response !== 'object' || Array.isArray(response)) return false;
	const { pagination, meta } = response as { pagination?: IDataObject; meta?: IDataObject };

	if (typeof pagination?.has_more_pages === 'boolean') return pagination.has_more_pages;
	if (typeof meta?.last_page === 'number') return Number(meta.current_page ?? page) < meta.last_page;

	return false;
}
