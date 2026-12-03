import sql from 'mssql';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cookies } from '@sveltejs/kit';

let pool: sql.ConnectionPool;
let transaction: sql.Transaction;
let userOid: string;
let notifiedSid: string;
let currentSid: string;
vi.mock('$env/dynamic/private', () => ({
	env: { NODE_ENV: 'test', ENTRA_TENANT_ID: 'test-tenant' }
}));
vi.mock('./db', () => ({ GetPool: async () => transaction }));
import { clearFrontChannelSession } from './auth';

describe.skipIf(process.env.TRUNK_TEST_DB !== '1')(
	'front-channel database session invalidation',
	() => {
		beforeEach(async () => {
			pool = await new sql.ConnectionPool({
				server: process.env.MSSQL_HOST!,
				port: Number(process.env.MSSQL_PORT ?? 1433),
				user: process.env.MSSQL_USER,
				password: process.env.MSSQL_PASSWORD,
				database: process.env.MSSQL_DATABASE,
				options: { encrypt: false, trustServerCertificate: true }
			}).connect();
			transaction = new sql.Transaction(pool);
			await transaction.begin();
			const migration = readFileSync(
				new URL('../../../db/migrations/20261105_entra_session.sql', import.meta.url),
				'utf8'
			).replace(/^GO\s*$/gm, '');
			await transaction.request().query(migration);
			await transaction.request().query(migration);
			[userOid, notifiedSid, currentSid] = [randomUUID(), randomUUID(), randomUUID()];
			await transaction
				.request()
				.input('oid', userOid)
				.input('notified', notifiedSid)
				.input('current', currentSid).query(`
			INSERT dbo.Users (UserOid) VALUES (@oid);
			INSERT dbo.UserSessions (SessionId, UserOid, AccessToken, ExpiresAt, EntraSessionId)
			VALUES (NEWID(), @oid, '', DATEADD(hour,1,SYSUTCDATETIME()), @notified),
				(NEWID(), @oid, '', DATEADD(hour,1,SYSUTCDATETIME()), @notified),
				(NEWID(), @oid, '', DATEADD(hour,1,SYSUTCDATETIME()), @current);
		`);
			vi.stubGlobal(
				'fetch',
				vi.fn(
					async () =>
						new Response(
							JSON.stringify({ issuer: 'https://login.microsoftonline.com/test-tenant/v2.0' })
						)
				)
			);
		});
		afterEach(async () => {
			await transaction?.rollback();
			await pool?.close();
			vi.unstubAllGlobals();
		});

		it.each(['', '&iss=https%3A%2F%2Flogin.microsoftonline.com%2Ftest-tenant%2Fv2.0'])(
			'removes only matching sessions and tolerates repeated notifications %s',
			async (issuerQuery) => {
				const event = {
					url: new URL(
						`https://example.test/TRUNK/auth/frontchannel-logout?sid=${notifiedSid}${issuerQuery}`
					),
					cookies: { get: () => undefined, set: vi.fn() } as unknown as Cookies
				};
				// Neither an unknown provider SID nor an incorrect issuer may revoke any session.
				await clearFrontChannelSession({
					...event,
					url: new URL('https://example.test/TRUNK/auth/frontchannel-logout?sid=' + randomUUID())
				});
				await expect(
					clearFrontChannelSession({
						...event,
						url: new URL(
							'https://example.test/TRUNK/auth/frontchannel-logout?sid=' +
								notifiedSid +
								'&iss=https://invalid.test'
						)
					})
				).rejects.toMatchObject({ status: 400 });
				const before = await transaction
					.request()
					.input('oid', userOid)
					.query('SELECT COUNT(*) AS Count FROM dbo.UserSessions WHERE UserOid=@oid;');
				expect(before.recordset[0].Count).toBe(3);
				await clearFrontChannelSession(event);
				await clearFrontChannelSession(event);
				const result = await transaction
					.request()
					.input('oid', userOid)
					.query('SELECT EntraSessionId FROM dbo.UserSessions WHERE UserOid = @oid;');
				expect(result.recordset).toEqual([{ EntraSessionId: currentSid }]);
			}
		);
	}
);
