import { randomBytes } from 'node:crypto';
import sql from 'mssql';

export function isDuplicatePortalEndpoint(cause: unknown): boolean {
	return cause instanceof sql.RequestError &&
		cause.number === 2601 &&
		cause.message.includes('UX_Instances_Endpoint');
}

export async function createWithPortalEndpoint<T>(
	name: string,
	create: (endpoint: string) => Promise<T>
): Promise<T> {
	const slug = name.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase()
		.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 49).replace(/-+$/, '') || 'web';
	for (let attempt = 1; ; attempt++) {
		const endpoint = `${slug}-portal-${randomBytes(3).toString('hex')}`;
		try {
			return await create(endpoint);
		} catch (cause) {
			if (attempt === 5 || !isDuplicatePortalEndpoint(cause)) throw cause;
		}
	}
}
