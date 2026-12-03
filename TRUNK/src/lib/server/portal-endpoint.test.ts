import { describe, expect, it, vi } from 'vitest';
import sql from 'mssql';
import { createWithPortalEndpoint } from './portal-endpoint';
import { isPortalEndpoint } from '$lib/utils/portal-path';

describe('new portal endpoints', () => {
	it('adds a six-character suffix to a normalized portal name', async () => {
		const endpoint = await createWithPortalEndpoint(' Café & Operations ', async (value) => value);
		expect(endpoint).toMatch(/^cafe-operations-portal-[0-9a-f]{6}$/);
	});

	it('keeps the whole endpoint within its limit', async () => {
		const endpoint = await createWithPortalEndpoint('a'.repeat(120), async (value) => value);
		expect(endpoint).toHaveLength(63);
		expect(isPortalEndpoint(endpoint)).toBe(true);
	});

	it('retries a database collision on the endpoint index', async () => {
		const duplicate = Object.assign(new sql.RequestError('Duplicate key in UX_Instances_Endpoint'), {
			number: 2601
		});
		const create = vi.fn<(endpoint: string) => Promise<string>>()
			.mockRejectedValueOnce(duplicate)
			.mockImplementation(async (endpoint) => endpoint);
		await expect(createWithPortalEndpoint('Operations', create)).resolves.toMatch(/^operations-portal-/);
		expect(create).toHaveBeenCalledTimes(2);
	});
});
