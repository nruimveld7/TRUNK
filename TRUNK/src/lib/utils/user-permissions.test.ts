import { describe, expect, it } from 'vitest';
import {
	mergeUserPermissionDraft,
	userPermissionChanges,
	type UserPermissions
} from './user-permissions';

const member: UserPermissions = {
	role: 'Member',
	canAcknowledgeAlarms: false,
	canReceiveNotifications: false
};

describe('user permissions across sessions', () => {
	it('updates an untouched editor with remote access and notification changes', () => {
		const remote: UserPermissions = {
			role: 'Manager',
			canAcknowledgeAlarms: true,
			canReceiveNotifications: true
		};
		expect(mergeUserPermissionDraft(member, member, remote)).toEqual(remote);
	});

	it('keeps a local notification edit while receiving a remote access change', () => {
		const draft = { ...member, canReceiveNotifications: true };
		const remote = { ...member, role: 'Maintainer' as const, canAcknowledgeAlarms: true };
		const merged = mergeUserPermissionDraft(member, draft, remote);
		expect(merged).toEqual({ ...remote, canReceiveNotifications: true });
		expect(userPermissionChanges(remote, merged)).toEqual({ canReceiveNotifications: true });
	});

	it('keeps a local access edit while receiving remote notification and acknowledgement changes', () => {
		const draft = { ...member, role: 'Maintainer' as const };
		const remote = { ...member, canReceiveNotifications: true, canAcknowledgeAlarms: true };
		const merged = mergeUserPermissionDraft(member, draft, remote);
		expect(merged).toEqual({ ...remote, role: 'Maintainer' });
		expect(userPermissionChanges(remote, merged)).toEqual({ roleName: 'Maintainer' });
	});

	it('preserves explicit revocations of both boolean permissions', () => {
		const saved = { ...member, canReceiveNotifications: true, canAcknowledgeAlarms: true };
		expect(userPermissionChanges(saved, member)).toEqual({
			canAcknowledgeAlarms: false,
			canReceiveNotifications: false
		});
		expect(mergeUserPermissionDraft(saved, member, { ...saved, role: 'Manager' })).toEqual({
			...member,
			role: 'Manager'
		});
	});

	it('does not resend untouched fields after a remote update matches local edits', () => {
		const draft = { ...member, canReceiveNotifications: true };
		const remote = { ...draft, role: 'Maintainer' as const };
		const merged = mergeUserPermissionDraft(member, draft, remote);
		expect(userPermissionChanges(remote, merged)).toEqual({});
	});

	it('never changes the stored snapshots while merging', () => {
		const saved = Object.freeze({ ...member });
		const draft = Object.freeze({ ...member, canAcknowledgeAlarms: true });
		const remote = Object.freeze({ ...member, canReceiveNotifications: true });
		expect(mergeUserPermissionDraft(saved, draft, remote)).toEqual({
			...member,
			canAcknowledgeAlarms: true,
			canReceiveNotifications: true
		});
		expect(saved).toEqual(member);
	});
});
