import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { GetPool } from '$lib/server/db';
import { isBootstrapManager, requireInstanceRole } from '$lib/server/instance-access';
import { publishInstanceChange } from '$lib/server/change-events';

function parseInstanceId(value: unknown): number {
	if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw error(400, 'instanceId is required');
	return value;
}

function parseIsActive(value: unknown): boolean {
	if (typeof value !== 'boolean') throw error(400, 'isActive is required');
	return value;
}

function parseExpectedVersionAt(value: unknown): string | null {
	if (value === null || value === undefined || value === '') return null;
	if (typeof value !== 'string') throw error(400, 'expectedVersionAt is invalid');
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) throw error(400, 'expectedVersionAt is invalid');
	return parsed.toISOString();
}

function parseConfirmDeactivation(value: unknown): boolean {
	if (value === undefined) return false;
	return value === true;
}

export const POST: RequestHandler = async ({ locals, request }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');

	const body = await request.json().catch(() => null);
	const instanceId = parseInstanceId(body?.instanceId);
	const isActive = parseIsActive(body?.isActive);
	const expectedVersionAt = parseExpectedVersionAt(body?.expectedVersionAt);
	const confirmDeactivation = parseConfirmDeactivation(body?.confirmDeactivation);
	await requireInstanceRole({
		userOid: user.id,
		instanceId,
		minimumRole: 'Manager',
		message: 'Only managers can change instance state'
	});

	const pool = await GetPool();
	const instanceResult = await pool.request().input('instanceId', instanceId).query(`
		SELECT TOP (1)
			InstanceId,
			IsActive,
			COALESCE(UpdatedAt, CreatedAt) AS VersionAt
		FROM dbo.Instances
		WHERE InstanceId = @instanceId;
	`);
	const instance = instanceResult.recordset?.[0] as
		| {
				InstanceId: number;
				IsActive: boolean;
				VersionAt: Date | null;
		  }
		| undefined;

	if (!instance) {
		throw error(404, 'Instance not found');
	}

	const currentVersionAtIso = instance.VersionAt ? new Date(instance.VersionAt).toISOString() : null;
	if (expectedVersionAt && currentVersionAtIso && expectedVersionAt !== currentVersionAtIso) {
		return json(
			{
				code: 'CHART_CONCURRENT_MODIFICATION',
				message: 'This instance changed while you were editing. Review the latest values and retry.'
			},
			{ status: 409 }
		);
	}

	const actorIsBootstrapManager = await isBootstrapManager(user.id);

	if (!isActive) {
		const managerCountResult = await pool
			.request()
			.input('instanceId', instanceId)
			.input('userOid', user.id)
			.query(`
			SELECT
				SUM(CASE WHEN hu.UserOid <> @userOid THEN 1 ELSE 0 END) AS OtherManagerCount
			FROM dbo.InstanceUsers hu
			INNER JOIN dbo.Roles r ON r.RoleId = hu.RoleId
			WHERE hu.InstanceId = @instanceId
			  AND r.RoleName = 'Manager';
		`);
		const otherManagerCount = Number(managerCountResult.recordset?.[0]?.OtherManagerCount ?? 0);

		if (otherManagerCount > 0) {
			const removeResult = await pool
				.request()
				.input('instanceId', instanceId)
				.input('userOid', user.id)
				.query(`
					BEGIN TRY
						BEGIN TRANSACTION;

						UPDATE dbo.Users
						SET DefaultInstanceId = NULL,
							UpdatedAt = SYSUTCDATETIME()
						WHERE UserOid = @userOid
						  AND DefaultInstanceId = @instanceId;

						UPDATE dbo.UserSessions
						SET ActiveInstanceId = NULL
						WHERE UserOid = @userOid
						  AND ActiveInstanceId = @instanceId;

						DELETE cu
						FROM dbo.InstanceUsers cu
						WHERE cu.InstanceId = @instanceId
						  AND cu.UserOid = @userOid;

						SELECT @@ROWCOUNT AS RemovedMembershipCount;

						COMMIT TRANSACTION;
					END TRY
					BEGIN CATCH
						IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
						THROW;
					END CATCH
				`);
			const removedMembershipCount = Number(
				removeResult.recordset?.[0]?.RemovedMembershipCount ?? 0
			);
			if (!actorIsBootstrapManager && removedMembershipCount <= 0) {
				throw error(409, 'Unable to remove your instance access.');
			}

			publishInstanceChange({
				instanceId,
				scope: 'access',
				changeType: 'instance-access-removed',
				actorUserOid: user.id
			});

			return json({
				ok: true,
				instanceId,
				isActive: instance.IsActive,
				mode: 'manager_removed',
				versionAt: currentVersionAtIso
			});
		}
	}

	if (!isActive && !confirmDeactivation) {
		return json(
			{
				code: 'CHART_DEACTIVATION_CONFIRMATION_REQUIRED',
				action: 'DELETE_CHART',
				managerCount: 0,
				message:
					'This instance and all related data will be permanently deleted. Continue?'
			},
			{ status: 409 }
		);
	}

	if (isActive) {
		const updateResult = await pool
			.request()
			.input('instanceId', instanceId)
			.input('userOid', user.id)
			.query(`
				UPDATE dbo.Instances
				SET IsActive = 1,
					UpdatedAt = SYSUTCDATETIME(),
					UpdatedBy = @userOid
				OUTPUT INSERTED.InstanceId, INSERTED.IsActive, COALESCE(INSERTED.UpdatedAt, INSERTED.CreatedAt) AS VersionAt
				WHERE InstanceId = @instanceId;
			`);
		const updated = updateResult.recordset?.[0] as
			| {
					InstanceId: number;
					IsActive: boolean;
					VersionAt: Date | null;
			  }
			| undefined;
		if (!updated) {
			throw error(404, 'Instance not found');
		}
		publishInstanceChange({
			instanceId,
			scope: 'instance',
			changeType: 'instance-state-updated',
			actorUserOid: user.id
		});

		return json({
			ok: true,
			instanceId: updated.InstanceId,
			isActive: updated.IsActive,
			mode: 'instance_state_updated',
			versionAt: updated.VersionAt ? new Date(updated.VersionAt).toISOString() : null
		});
	}


	await pool
		.request()
		.input('instanceId', instanceId)
		.input('userOid', user.id)
		.query(`
			BEGIN TRY
				BEGIN TRANSACTION;

				UPDATE dbo.Users
				SET DefaultInstanceId = NULL,
					UpdatedAt = SYSUTCDATETIME()
				WHERE DefaultInstanceId = @instanceId;

				UPDATE dbo.UserSessions
				SET ActiveInstanceId = NULL
				WHERE ActiveInstanceId = @instanceId;

				DELETE cu
				FROM dbo.InstanceUsers cu
				WHERE cu.InstanceId = @instanceId;

				DELETE ch
				FROM dbo.Instances ch
				WHERE ch.InstanceId = @instanceId;

				COMMIT TRANSACTION;
			END TRY
			BEGIN CATCH
				IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
				THROW;
			END CATCH
		`);

	publishInstanceChange({
		instanceId,
		scope: 'instance',
		changeType: 'instance-deleted',
		actorUserOid: user.id
	});

	return json({
		ok: true,
		instanceId,
		isActive: false,
		mode: 'instance_deleted',
		versionAt: null
	});
};
