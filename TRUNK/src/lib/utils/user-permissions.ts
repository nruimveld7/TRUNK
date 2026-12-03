export type UserPermissions = {
	role: 'Member' | 'Maintainer' | 'Manager';
	canAcknowledgeAlarms: boolean;
	canReceiveNotifications: boolean;
};

export function mergeUserPermissionDraft(
	saved: UserPermissions,
	draft: UserPermissions,
	next: UserPermissions
): UserPermissions {
	return {
		role: draft.role !== saved.role ? draft.role : next.role,
		canAcknowledgeAlarms:
			draft.canAcknowledgeAlarms !== saved.canAcknowledgeAlarms
				? draft.canAcknowledgeAlarms
				: next.canAcknowledgeAlarms,
		canReceiveNotifications:
			draft.canReceiveNotifications !== saved.canReceiveNotifications
				? draft.canReceiveNotifications
				: next.canReceiveNotifications
	};
}

// Send only edited fields so saving a notification preference cannot overwrite a remote role change.
export function userPermissionChanges(saved: UserPermissions, draft: UserPermissions) {
	const changes: {
		roleName?: UserPermissions['role'];
		canAcknowledgeAlarms?: boolean;
		canReceiveNotifications?: boolean;
	} = {};
	if (draft.role !== saved.role) changes.roleName = draft.role;
	if (draft.canAcknowledgeAlarms !== saved.canAcknowledgeAlarms) {
		changes.canAcknowledgeAlarms = draft.canAcknowledgeAlarms;
	}
	if (draft.canReceiveNotifications !== saved.canReceiveNotifications) {
		changes.canReceiveNotifications = draft.canReceiveNotifications;
	}
	return changes;
}
