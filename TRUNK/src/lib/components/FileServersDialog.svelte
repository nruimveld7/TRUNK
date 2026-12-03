<script lang="ts">
	import { onMount } from 'svelte';
	import { base } from '$app/paths';
	import Icon from './PortalIcon.svelte';
	import PortalDialog from './PortalDialog.svelte';
	import ThemedToggle from './ThemedToggle.svelte';

	// File Servers: SFTP credentials for this portal's file links. Opens over the card editor so
	// a half-finished card is never lost.
	export let instanceId: number;
	export let prefillHost = '';
	export let onClose: () => void;
	export let onChanged: (hosts: string[]) => void = () => {};

	type Server = {
		id: number;
		name: string;
		host: string;
		port: number;
		username: string;
		rootPath: string;
		allowPersonal: boolean;
		hostKey: string | null;
		hostKeyTrustedAt: string | null;
		lastResult: string | null;
		lastCheckedAt: string | null;
		version: string;
		catalogLinks: number;
		personalLinks: number;
	};
	type Draft = {
		id: number | null;
		name: string;
		host: string;
		port: string;
		username: string;
		password: string;
		replacePassword: boolean;
		rootPath: string;
		allowPersonal: boolean;
		version: string;
	};
	type TestResult = {
		ok: boolean;
		message: string;
		hostKey: string | null;
		previousHostKey: string | null;
		hostKeyChanged: boolean;
	};

	let servers: Server[] = [];
	let portalIsPublic = false;
	let loading = true;
	let error = '';
	let draft: Draft | null = null;
	let busy: 'test' | 'save' | 'delete' | null = null;
	let test: TestResult | null = null;
	let trustKey: string | null = null;
	let pendingDelete: Server | null = null;
	let infoOpen = false;

	const statusText: Record<string, string> = {
		ok: 'Verified',
		unreachable: 'Unreachable',
		auth: 'Sign-in failed',
		hostkey: 'Key changed',
		root: 'Folder missing',
		error: 'Error'
	};

	function url(path = '') {
		return `${base}/api/portal/file-servers${path}${path.includes('?') ? '&' : '?'}instanceId=${instanceId}`;
	}
	async function body(response: Response) {
		const data = await response
			.json()
			.catch(() => ({ message: `Request failed (${response.status})` }));
		return { ok: response.ok, status: response.status, data };
	}

	async function load() {
		loading = true;
		try {
			const result = await body(await fetch(url(), { cache: 'no-store' }));
			if (!result.ok) throw new Error(result.data.message);
			servers = result.data.servers;
			portalIsPublic = result.data.portalIsPublic;
			onChanged(servers.map((s) => s.host));
			error = '';
		} catch (e) {
			error = e instanceof Error ? e.message : 'Unable to load file servers';
		} finally {
			loading = false;
		}
	}

	function edit(server?: Server, host = '') {
		test = null;
		trustKey = null;
		pendingDelete = null;
		error = '';
		draft = server
			? {
					id: server.id,
					name: server.name,
					host: server.host,
					port: String(server.port),
					username: server.username,
					password: '',
					replacePassword: false,
					rootPath: server.rootPath === '/' ? '' : server.rootPath,
					allowPersonal: server.allowPersonal,
					version: server.version
				}
			: {
					id: null,
					name: '',
					host,
					port: '22',
					username: '',
					password: '',
					replacePassword: true,
					rootPath: '',
					allowPersonal: false,
					version: ''
				};
	}

	function payload(d: Draft) {
		return {
			id: d.id,
			name: d.name,
			host: d.host,
			port: d.port,
			username: d.username,
			password: d.replacePassword ? d.password : '',
			rootPath: d.rootPath,
			allowPersonal: d.allowPersonal,
			version: d.version || undefined,
			trustHostKey: trustKey ?? undefined
		};
	}

	function send(path: string, method: string, data?: unknown) {
		return fetch(url(path), {
			method,
			headers: { 'content-type': 'application/json' },
			body: data === undefined ? undefined : JSON.stringify(data)
		});
	}

	async function runTest() {
		if (!draft || busy) return;
		busy = 'test';
		error = '';
		test = null;
		try {
			const result = await body(await send('/test', 'POST', payload(draft)));
			test = result.ok
				? {
						ok: true,
						message: 'Connected.',
						hostKey: result.data.hostKey,
						previousHostKey: result.data.previousHostKey,
						hostKeyChanged: result.data.hostKeyChanged
					}
				: {
						ok: false,
						message: result.data.message,
						hostKey: result.data.hostKey ?? null,
						previousHostKey: null,
						hostKeyChanged: false
					};
		} catch {
			test = {
				ok: false,
				message: 'Unable to test the connection',
				hostKey: null,
				previousHostKey: null,
				hostKeyChanged: false
			};
		} finally {
			busy = null;
		}
	}

	async function save() {
		if (!draft || busy) return;
		busy = 'save';
		error = '';
		try {
			const result = await body(
				await send(draft.id ? `/${draft.id}` : '', draft.id ? 'PATCH' : 'POST', payload(draft))
			);
			if (result.status === 409 && result.data.code === 'hostkey') {
				test = {
					ok: false,
					message: result.data.message,
					hostKey: result.data.hostKey,
					previousHostKey: result.data.previousHostKey,
					hostKeyChanged: true
				};
				return;
			}
			if (!result.ok) throw new Error(result.data.message);
			draft = null;
			test = null;
			trustKey = null;
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Unable to save file server';
		} finally {
			busy = null;
		}
	}

	async function remove(server: Server) {
		busy = 'delete';
		error = '';
		try {
			const result = await body(await send(`/${server.id}?version=${server.version}`, 'DELETE'));
			if (!result.ok) throw new Error(result.data.message);
			if (draft?.id === server.id) draft = null;
			await load();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Unable to delete file server';
		} finally {
			busy = null;
		}
	}

	// Confirmations stay inside this dialog: a page-level overlay would render behind the modal.
	function setAllowPersonal(checked: boolean) {
		if (draft) draft.allowPersonal = checked;
	}

	function linkCount(server: Server) {
		const total = server.catalogLinks + server.personalLinks;
		return `${total} link${total === 1 ? '' : 's'}`;
	}

	onMount(async () => {
		await load();
		if (prefillHost && !servers.some((s) => s.host === prefillHost.toLowerCase()))
			edit(undefined, prefillHost.toLowerCase());
	});
</script>

<PortalDialog
	titleId="file-servers-title"
	dialogClass="file-servers-dialog"
	onDismiss={() => {
		if (!busy) onClose();
	}}
>
	<div class="dialog-head">
		<h3 id="file-servers-title">File Servers</h3>
		<button class="mini" disabled={!!busy} aria-label="Close File Servers" on:click={onClose}
			><Icon name="close" /></button
		>
	</div>
	<div class="dialog-body">
		{#if error}<div class="error" role="alert">{error}</div>{/if}
		<div class="formsection file-servers-heading">
			<span>Servers</span><button
				class="mini info-button"
				type="button"
				aria-label="File Server Instructions"
				aria-haspopup="dialog"
				on:click={() => (infoOpen = true)}><Icon name="info" /></button
			>
		</div>
		<div class="file-server-list" aria-busy={loading}>
			{#each servers as server (server.id)}
				<div class="file-server-row" class:selected={draft?.id === server.id}>
					<div class="file-server-main">
						<strong>{server.name}</strong>
						<span
							>{server.host} · {server.username} · {server.rootPath === '/'
								? 'Whole account'
								: server.rootPath}</span
						>
						<span
							>{linkCount(server)}{server.allowPersonal ? ' · My Applications allowed' : ''}</span
						>
					</div>
					<span
						class={`file-server-state ${server.lastResult ?? 'untested'}`}
						title={server.lastCheckedAt
							? `Last checked ${new Date(server.lastCheckedAt).toLocaleString()}`
							: ''}>{statusText[server.lastResult ?? ''] ?? 'Not tested'}</span
					>
					<button
						class="mini"
						disabled={!!busy}
						aria-label={`Edit ${server.name}`}
						title="Edit"
						on:click={() => edit(server)}><Icon name="edit" size={14} /></button
					>
				</div>
			{:else}
				{#if !loading}<div class="help">No file servers yet.</div>{/if}
			{/each}
		</div>
		{#if !draft}
			<button
				type="button"
				class="btn file-server-add"
				disabled={!!busy || loading}
				on:click={() => edit()}><Icon name="plus" size={14} /> Add File Server</button
			>
		{:else}
			<form class="file-server-form" on:submit|preventDefault={save}>
				<div class="formsection">
					<span>{draft.id ? 'Edit File Server' : 'Add File Server'}</span>
					<span class="file-server-protocol">Connects over SFTP</span>
				</div>
				<label class="field"
					>Name<input
						bind:value={draft.name}
						required
						maxlength="80"
						placeholder="Engineering NAS"
						autocomplete="off"
					/></label
				>
				<div class="file-server-hostline">
					<label class="field"
						>Host<input
							bind:value={draft.host}
							required
							maxlength="253"
							placeholder="nas or 172.28.64.14"
							autocomplete="off"
							spellcheck="false"
						/></label
					>
					<label class="field"
						>Port<input
							bind:value={draft.port}
							inputmode="numeric"
							maxlength="5"
							placeholder="22"
						/></label
					>
				</div>
				<label class="field"
					>Username<input
						bind:value={draft.username}
						required
						maxlength="128"
						autocomplete="off"
						spellcheck="false"
					/></label
				>
				{#if draft.replacePassword}
					<label class="field"
						>Password<input
							bind:value={draft.password}
							type="password"
							required={!draft.id}
							maxlength="512"
							autocomplete="new-password"
						/></label
					>
				{:else}
					<div class="field">
						<span class="file-server-label">Password</span>
						<div class="file-server-saved">
							<span>•••••••• saved</span>
							<button
								type="button"
								class="btn"
								on:click={() => draft && (draft.replacePassword = true)}>Replace</button
							>
						</div>
					</div>
				{/if}
				<label class="field"
					>Limit to folder (optional)<input
						bind:value={draft.rootPath}
						maxlength="1024"
						placeholder="/Engineering/Public"
						spellcheck="false"
					/></label
				>
				<div class="integration-toggle file-server-personal">
					<span>Allow in My Applications</span><ThemedToggle
						label="Allow in My Applications"
						showState={false}
						checked={draft.allowPersonal}
						disabled={!!busy}
						on:change={(e) => setAllowPersonal(e.detail.checked)}
					/>
				</div>
				{#if draft.allowPersonal}
					<p class="file-server-warning" role="note">
						{portalIsPublic
							? 'This portal is public, so every signed-in TRUNK user'
							: 'Anyone who can view this portal'} can link any file this account can read{draft.rootPath
							? ` inside ${draft.rootPath}`
							: ''} in their My Applications. This includes any potentially sensitive files!
					</p>
				{/if}
				{#if test}
					<div
						class={`file-server-test ${test.ok && !test.hostKeyChanged ? 'ok' : 'problem'}`}
						role="status"
					>
						{#if test.hostKeyChanged}
							<div>
								This server's identity key has changed since it was trusted. That's expected after
								the server is reinstalled or replaced; otherwise, don't trust it.
							</div>
							{#if trustKey !== test.hostKey}
								<button
									type="button"
									class="btn danger"
									on:click={() => test && (trustKey = test.hostKey)}>Trust New Key</button
								>
							{:else}
								<div>The new key will be trusted when you save.</div>
							{/if}
						{:else}
							<div>{test.message}</div>
						{/if}
					</div>
				{/if}
				{#if pendingDelete}
					<div class="file-server-test problem" role="alert">
						<div>
							Delete {pendingDelete.name}? {linkCount(pendingDelete)} use {pendingDelete.host} and will
							stop downloading until a file server for it is added again.
						</div>
						<div class="file-server-confirm">
							<button
								type="button"
								class="btn file-server-footer-button"
								disabled={!!busy}
								on:click={() => (pendingDelete = null)}>Keep</button
							>
							<button
								type="button"
								class="btn danger file-server-footer-button"
								disabled={!!busy}
								on:click={() => {
									const server = pendingDelete;
									pendingDelete = null;
									if (server) void remove(server);
								}}>{busy === 'delete' ? 'Deleting…' : 'Delete'}</button
							>
						</div>
					</div>
				{/if}
				<div class="file-server-actions">
					<button type="button" class="btn" disabled={!!busy} on:click={runTest}
						>{busy === 'test' ? 'Testing…' : 'Test Connection'}</button
					>
					{#if draft.id}<button
							type="button"
							class="btn danger"
							disabled={!!busy}
							on:click={() => (pendingDelete = servers.find((s) => s.id === draft?.id) ?? null)}
							>Delete</button
						>{/if}
					<span class="file-server-spacer"></span>
					<button
						type="button"
						class="btn file-server-footer-button"
						disabled={!!busy}
						on:click={() => {
							draft = null;
							pendingDelete = null;
						}}>Cancel</button
					>
					<button type="submit" class="btn primary file-server-footer-button" disabled={!!busy}
						>{busy === 'save' ? 'Saving…' : 'Save'}</button
					>
				</div>
			</form>
		{/if}
	</div>
</PortalDialog>

{#if infoOpen}
	<PortalDialog
		dialogClass="integration-instructions"
		titleId="file-servers-info-title"
		onDismiss={() => (infoOpen = false)}
	>
		<div class="dialog-head">
			<h3 id="file-servers-info-title">File Servers</h3>
			<button
				class="mini"
				aria-label="Close File Server Instructions"
				on:click={() => (infoOpen = false)}><Icon name="close" /></button
			>
		</div>
		<div class="dialog-body">
			<h4>How file links work</h4>
			<p>
				A card whose destination is a network path, such as \\server\share\folder\file.pdf,
				downloads that file through TRUNK. TRUNK signs in to the matching file server below, reads
				the file over SFTP and streams it straight to the browser. TRUNK never stores the file.
			</p>
			<p>
				Each portal has its own file servers. The host in a card's path must match a server's Host
				exactly, for example both <code>nas</code> or both its IP address. Paths are case-sensitive on
				most servers.
			</p>
			<p>
				A host can be added more than once with different Limit to folder settings, for example a
				separate account per department folder. Each link uses the entry with the deepest folder
				that contains it, so a file under /share/Public uses the /share/Public entry rather than a
				/share entry. Changing an entry's folder can move existing links to another entry.
			</p>
			<h4>Accounts and security</h4>
			<p>
				Use a dedicated read-only account limited to the folders you mean to share. Everyone who can
				see a card can download its file with this account's access, even if they couldn't open the
				share themselves. Passwords are encrypted in TRUNK and are never shown again after saving.
			</p>
			<p>
				Limit to folder restricts every link to that folder, including through shortcuts and
				symbolic links. Leave it empty to allow everything the account can read.
			</p>
			<p>
				Saving tests the connection and trusts the server's identity key. If the key changes later,
				downloads stop until a maintainer reviews it and chooses Trust New Key.
			</p>
			<h4>My Applications</h4>
			<p>
				Allow in My Applications lets anyone who can view this portal add their own links to files
				on this server. Leave it off to allow only the cards maintainers create.
			</p>
			<h4>Downloads</h4>
			<p>
				Downloads require sign-in, run one at a time per user and are speed-limited so they can't
				saturate the network. With Status API on, file cards are checked every 15 minutes and show
				Available, Missing or Unreachable.
			</p>
			<h4>Synology NAS setup</h4>
			<p>
				In Control Panel, File Services, FTP, enable the SFTP service. Create a user with Read only
				permission on the shared folders to serve and allow only the FTP application, which covers
				SFTP. Shared folders appear at the root, so \\nas\Engineering\file.pdf is read from
				/Engineering/file.pdf.
			</p>
		</div>
	</PortalDialog>
{/if}

<style>
	.file-servers-heading {
		margin-top: 0;
		padding-top: 0;
		border-top: 0;
	}
	.file-server-list {
		display: grid;
		gap: 8px;
		margin-bottom: 12px;
	}
	.file-server-row {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 12px;
		border: 1px solid var(--edge);
		border-radius: 8px;
		background: var(--bg);
	}
	.file-server-row.selected {
		border-color: #a05b6b;
	}
	.file-server-main {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 2px;
		font-size: 12px;
	}
	.file-server-main span {
		color: var(--muted);
		font-size: 11px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.file-server-state {
		font-size: 10px;
		padding: 3px 7px;
		border-radius: 5px;
		border: 1px solid var(--edge);
		white-space: nowrap;
	}
	.file-server-state.ok {
		border-color: #64d49d80;
		color: #64d49d;
	}
	.file-server-state.unreachable,
	.file-server-state.auth,
	.file-server-state.hostkey,
	.file-server-state.root,
	.file-server-state.error {
		border-color: #f8717180;
		color: #f87171;
	}
	.file-server-add {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.file-server-protocol {
		font-size: 11px;
		font-weight: 600;
		color: var(--muted);
	}
	.file-server-hostline {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 90px;
		gap: 12px;
	}
	.file-server-label {
		font-size: 11px;
		font-weight: 650;
		color: var(--muted);
	}
	.file-server-saved {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 12px;
		min-height: 34px;
	}
	.file-server-personal {
		margin: 4px 0 12px;
	}
	.file-server-warning {
		margin: -4px 0 12px;
		font-size: 11px;
		line-height: 1.5;
		color: var(--alert-text);
	}
	.file-server-test {
		display: grid;
		gap: 6px;
		padding: 10px 12px;
		border-radius: 8px;
		border: 1px solid var(--edge);
		font-size: 12px;
		margin-bottom: 12px;
	}
	.file-server-test.ok {
		border-color: #64d49d80;
	}
	.file-server-test.problem {
		border-color: #f8717180;
	}
	.file-server-test .btn {
		justify-self: start;
	}
	.file-server-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.file-server-spacer {
		flex: 1;
	}
	.file-server-confirm {
		display: flex;
		gap: 8px;
	}
	.file-server-footer-button {
		width: 88px;
	}
</style>
