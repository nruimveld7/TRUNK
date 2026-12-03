type ChangeScope = 'instance' | 'access' | 'portal';

export type InstanceChangeEvent = {
	id: number;
	instanceId: number;
	scope: ChangeScope;
	actorUserOid?: string | null;
	changeType: string;
	createdAt: string;
};

type Subscriber = {
	instanceId: number;
	send: (event: InstanceChangeEvent) => void;
};

let nextEventId = 1;
const subscribers = new Set<Subscriber>();

export function publishInstanceChange(event: {
	instanceId: number;
	scope: ChangeScope;
	actorUserOid?: string | null;
	changeType: string;
}) {
	const instanceId = Number(event.instanceId);
	if (!Number.isInteger(instanceId) || instanceId <= 0) return;

	const payload: InstanceChangeEvent = {
		id: nextEventId++,
		instanceId,
		scope: event.scope,
		actorUserOid: event.actorUserOid ?? null,
		changeType: event.changeType,
		createdAt: new Date().toISOString()
	};

	for (const subscriber of subscribers) {
		if (subscriber.instanceId === instanceId) {
			subscriber.send(payload);
		}
	}
}

export function subscribeToInstanceChanges(args: {
	instanceId: number;
	send: (event: InstanceChangeEvent) => void;
}) {
	const subscriber: Subscriber = {
		instanceId: args.instanceId,
		send: args.send
	};
	subscribers.add(subscriber);
	return () => {
		subscribers.delete(subscriber);
	};
}
