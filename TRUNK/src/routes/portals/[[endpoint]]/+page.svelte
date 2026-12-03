<script lang="ts">
 import {base}from'$app/paths';
 import Portal from '$lib/components/Portal.svelte';
 import { portalDirectoryLink } from '$lib/portal';
 import{onMount}from'svelte';
 import { goto } from '$app/navigation';
 import { portalPath } from '$lib/utils/portal-path';
 import ThemeToggle from '$lib/components/ThemeToggle.svelte';
 import InstancesModal from '$lib/components/InstancesModal.svelte';
 import InstanceToolsModal from '$lib/components/InstanceToolsModal.svelte';
 import{fetchWithAuthRedirect}from'$lib/utils/fetchWithAuthRedirect';
 import{startSettingsRefresh}from'$lib/utils/settings-refresh';
 import{applyStoredTheme}from'$lib/utils/theme';
 import type{PageData}from'./$types';
 export let data:PageData;
 type InstanceRole='Guest'|'Member'|'Maintainer'|'Manager';
 type Theme='light'|'dark';type ThemePreference=Theme|'system';
 let guestAccessUnavailable=data.endpoint !== null && data.instance === null;
 let defaultInstanceId = data.defaultInstanceId;
 let membershipRefreshRequestToken=0;
 let activeInstanceId=data.instance?.InstanceId ?? null;
 $: isDirectory = data.endpoint === null;
 $: pageTitle = isDirectory
  ? 'Web Portal Directory'
  : (instance?.InstanceId === data.instance?.InstanceId ? instance?.Name : data.instance?.Name) ?? 'Web Portal';
 let instance=data.instance;
 let instanceMemberships=data.instanceMemberships.map(m=>({...m,ThemeJson:m.PlaceholderThemeJson}));
 let userRole:InstanceRole|null=data.userRole;
 let currentUserOid=data.currentUserOid,currentUserName=data.currentUserName,currentUserEmail=data.currentUserEmail;
 let showInstancesModal=false,showToolsModal=false,usersRefreshToken=0;
 let theme:Theme='dark',systemTheme:Theme='dark',themePreferenceState:ThemePreference='system';
 let userMenuOpen=false,signOutInFlight=false,hydrated=false;
 let userMenuRootEl:HTMLDivElement|null=null;
	let currentUserInitials = "U";

	function resolveUserInitials(name: string | null, email: string | null, oid: string | null): string {
		const rawName = (name ?? "").trim();
		if (rawName) {
			const commaParts = rawName.split(",").map((part) => part.trim()).filter(Boolean);
			const normalizedName =
				commaParts.length >= 2 ? (commaParts[1] + " " + commaParts[0]) : rawName;
			const parts = normalizedName.split(/\s+/).filter(Boolean);
			if (parts.length >= 2) {
				return ((parts[0].charAt(0) || "") + (parts[1].charAt(0) || "")).toUpperCase();
			}
			if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
		}

		const fallback = (email ?? "").trim() || (oid ?? "").trim();
		if (!fallback) return "U";
		const fallbackParts = fallback
			.replace(/[@._-]+/g, " ")
			.trim()
			.split(/\s+/)
			.filter(Boolean);
		if (fallbackParts.length === 0) return "U";
		if (fallbackParts.length === 1) return fallbackParts[0].slice(0, 2).toUpperCase();
		return ((fallbackParts[0].charAt(0) || "") + (fallbackParts[1].charAt(0) || "")).toUpperCase();
	}
	$: currentUserInitials = resolveUserInitials(currentUserName, currentUserEmail, currentUserOid);
 function syncPageData(next: PageData) {
  membershipRefreshRequestToken++;
  defaultInstanceId = next.defaultInstanceId;
  guestAccessUnavailable = next.endpoint !== null && next.instance === null;
  const nextInstanceId = next.instance?.InstanceId ?? null;
  if (nextInstanceId !== activeInstanceId) showToolsModal = false;
  activeInstanceId = nextInstanceId;
  instance = next.instance;
  instanceMemberships = next.instanceMemberships.map((membership) => ({
   ...membership,
   ThemeJson: membership.PlaceholderThemeJson
  }));
  userRole = next.userRole;
  currentUserOid = next.currentUserOid;
  currentUserName = next.currentUserName;
  currentUserEmail = next.currentUserEmail;
 }

 $: syncPageData(data);
 $: if(!showInstancesModal&&instanceMemberships)applyStoredTheme(instanceMemberships.find(m=>m.InstanceId===instance?.InstanceId)?.ThemeJson);
 function canOpenTools(role:InstanceRole|null){return role==='Maintainer'||role==='Manager';}
 function canAssignManagerRole(role:InstanceRole|null){return role==='Manager';}
 function applyTheme(next:Theme){if(typeof document==='undefined')return;document.documentElement.dataset.theme=next;document.body.dataset.theme=next;}
 function persistThemePreference(preference:ThemePreference){localStorage.setItem('trunk.themePreference',preference);if(currentUserOid)void fetch(`${base}/api/preferences`,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({themePreference:preference})});}
 function toggleTheme(){themePreferenceState=themePreferenceState==='system'?'dark':themePreferenceState==='dark'?'light':'system';theme=themePreferenceState==='system'?systemTheme:themePreferenceState;applyTheme(theme);persistThemePreference(themePreferenceState);}
 function toggleUserMenu(){userMenuOpen=!userMenuOpen;}
 async function signOut(){if(signOutInFlight)return;signOutInFlight=true;userMenuOpen=false;const returnTo=!currentUserOid && isDirectory ? `${base}/` : `${window.location.pathname}${window.location.search}`;window.location.assign(`${base}/auth/${currentUserOid?'logout':'login'}?returnTo=${encodeURIComponent(returnTo)}`);}
 async function refreshMemberships() {
  const token = ++membershipRefreshRequestToken;
  const response = await fetchWithAuthRedirect(
   `${base}/api/instances/memberships?instanceId=${data.instance?.InstanceId ?? ''}`,
   { cache: 'no-store' },
   base
  );
  if (!response?.ok) return;
  const payload = await response.json();
  if (token !== membershipRefreshRequestToken) return;
  defaultInstanceId = payload.defaultInstanceId;
  instanceMemberships = payload.memberships.map((membership: PageData['instanceMemberships'][number]) => ({
   ...membership,
   ThemeJson: membership.PlaceholderThemeJson
  }));
  const active = data.endpoint === null ? undefined : instanceMemberships.find((membership) =>
   data.instance ? membership.InstanceId === data.instance.InstanceId : membership.Endpoint === data.endpoint
  );
  if (active && active.Endpoint !== data.endpoint) {
   await goto(`${base}${portalPath(active.Endpoint)}`, { replaceState: true });
   return;
  }
  guestAccessUnavailable = data.endpoint !== null && !active;
  activeInstanceId = active?.InstanceId ?? null;
  instance = active ? { InstanceId: active.InstanceId, Name: active.Name } : null;
  userRole = active?.RoleName ?? null;
  currentUserOid = payload.currentUserOid;
  currentUserName = payload.currentUserName;
  currentUserEmail = payload.currentUserEmail;
  if (!canOpenTools(userRole)) showToolsModal = false;
 }

 $: portalLinks = instanceMemberships.map((portal) => portalDirectoryLink(base, portal));

 onMount(()=>{
  const media=matchMedia('(prefers-color-scheme:light)');systemTheme=media.matches?'light':'dark';
  const saved=localStorage.getItem('trunk.themePreference');themePreferenceState=currentUserOid?data.themePreference:(saved==='dark'||saved==='light'?saved:'system');theme=themePreferenceState==='system'?systemTheme:themePreferenceState;applyTheme(theme);hydrated=true;
  const onMedia=()=>{systemTheme=media.matches?'light':'dark';if(themePreferenceState==='system'){theme=systemTheme;applyTheme(theme);}};
  const onMouse=(e:MouseEvent)=>{if(userMenuRootEl&&!userMenuRootEl.contains(e.target as Node))userMenuOpen=false;};
  const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')userMenuOpen=false;};
  media.addEventListener('change',onMedia);document.addEventListener('mousedown',onMouse);window.addEventListener('keydown',onKey);document.body.classList.add('app-shell-route');const stop=startSettingsRefresh(refreshMemberships);
  return()=>{stop();media.removeEventListener('change',onMedia);document.removeEventListener('mousedown',onMouse);window.removeEventListener('keydown',onKey);document.body.classList.remove('app-shell-route');};
 });
</script>
<svelte:head><title>{pageTitle}</title></svelte:head>
<div class="app">
	<div class="card">
		<div class="cardScroll">
			<div class="topbar">
				<div class="topbarTitleSlot">
					{#if isDirectory || instanceMemberships.length > 0 || guestAccessUnavailable}
						<button
							type="button"
							class="title titleButton"
							on:click={() => (showInstancesModal = true)}
							disabled={!hydrated}
                            aria-label="Open Web Portal Setup"
						>
							{pageTitle}
						</button>
					{:else}
						<div class="title">{pageTitle}</div>
					{/if}
				</div>
				<div class="topbarCenter"></div>
				<div class="topbarActions">
					{#if !isDirectory && canOpenTools(userRole)}
						<button
							type="button"
							class="actionBtn instanceToolsBtn"
							disabled={!hydrated}
                            aria-label="Open Users"
							title="Open Users"
							on:click={() => (showToolsModal = true)}
						>
							<svg class="instanceToolsIcon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
								<circle cx="9" cy="8" r="2.6"></circle>
								<circle cx="15.6" cy="9.1" r="2.2"></circle>
								<path d="M4.8 16.8c0-2.6 2.2-4.3 4.8-4.3s4.8 1.7 4.8 4.3" />
								<path d="M12.8 16.6c0-1.9 1.5-3.2 3.5-3.2s3.3 1.2 3.3 3.2" />
							</svg>
						</button>
					{/if}
					<ThemeToggle
                        disabled={!hydrated}
						mode="cycle"
						themePreference={themePreferenceState}
						effectiveTheme={theme}
						onToggle={toggleTheme}
					/>
					
					<div class="userMenu" bind:this={userMenuRootEl}>
						<button
							type="button"
							class="userMenuTrigger"
							disabled={!hydrated}
                            aria-label="Open User Menu"
							title="Open User Menu"
							aria-expanded={userMenuOpen}
							on:click={toggleUserMenu}
						>
							{#if currentUserOid}
                                {currentUserInitials}
                            {:else}
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
                                    <circle cx="12" cy="7.5" r="4" />
                                    <path d="M4 21v-2a8 8 0 0 1 16 0v2Z" />
                                </svg>
                            {/if}
						</button>
						{#if userMenuOpen}
							<div class="userMenuPopover" role="menu" aria-label="User Menu">
								<button
									type="button"
									class="userMenuItem"
									role="menuitem"
									on:click={() => void signOut()}
									disabled={signOutInFlight}
								>
									{currentUserOid ? (signOutInFlight ? "Signing Out..." : "Sign Out") : (signOutInFlight ? "Signing In..." : "Sign In")}
								</button>
							</div>
						{/if}
					</div>
				</div>
			</div>
{#key currentUserOid}
	<Portal
		onAccessUnavailable={refreshMemberships}
		onInstanceChange={() => {
			usersRefreshToken++;
			void refreshMemberships();
		}}
		instanceId={guestAccessUnavailable ? null : instance?.InstanceId ?? null}
		role={userRole}
		signedIn={!!currentUserOid}
		refreshToken={usersRefreshToken}
		directoryLinks={isDirectory ? portalLinks : null}
	>
		{#if guestAccessUnavailable}
			<section class="section">
				<h1>Web Portal unavailable</h1>
				<p>Check the URL or sign in with an account that has access.</p>
			</section>
		{/if}

	</Portal>
{/key}
</div></div></div>
<InstancesModal
	open={showInstancesModal}
	signedIn={!!currentUserOid}
	{isDirectory}
	{defaultInstanceId}
	requestedInstanceId={data.instance?.InstanceId ?? null}
	activeInstanceId={activeInstanceId}
	instanceMemberships={instanceMemberships.map((membership) => ({ ...membership, VersionAt: membership.VersionAt ?? null }))}
	currentThemeMode={theme}
	onThemeModeChange={(nextMode) => {
		themePreferenceState = nextMode;
		theme = nextMode;
		applyTheme(theme);
		persistThemePreference(themePreferenceState);
	}}
	onClose={() => (showInstancesModal = false)}
	onMembershipsRefresh={async () => {
		await refreshMemberships();
	}}
/>

<InstanceToolsModal
	open={showToolsModal}
	activeInstanceId={activeInstanceId}
	{usersRefreshToken}
	canAssignManagerRole={canAssignManagerRole(userRole)}
	currentUserOid={currentUserOid ?? ''}
	onClose={() => (showToolsModal = false)}
	onInstanceRefresh={async () => {
		await refreshMemberships();
	}}
/>


<style>
	:global(:root) {
		--theme-dark-canvas-background: #0b0d12;
		--theme-light-canvas-background: #edf0f4;
		--theme-dark-canvas-accent: #c8102e;
		--theme-light-canvas-accent: #c8102e;
	}

	:global(html[data-theme='dark']) {
		--canvas-background: var(--theme-dark-canvas-background);
		--canvas-accent: var(--theme-dark-canvas-accent);
	}

	:global(html[data-theme='light']) {
		--canvas-background: var(--theme-light-canvas-background);
		--canvas-accent: var(--theme-light-canvas-accent);
	}

	.actionBtn {
		appearance: none;
		border: 1px solid var(--interactive-border);
		border-radius: 999px;
		background: var(--interactive-bg);
		color: var(--text);
		padding: 8px 12px;
		font-size: 13px;
		font-weight: 760;
		cursor: pointer;
	}

	.actionBtn:hover {
		background: var(--interactive-bg-hover);
		border-color: var(--interactive-border-hover);
	}

	.instanceToolsBtn {
		width: 38px;
		height: 38px;
		padding: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	.instanceToolsIcon {
		width: 18px;
		height: 18px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.userMenuTrigger {
		appearance: none;
		width: 38px;
		height: 38px;
		border-radius: 999px;
		border: 1px solid var(--interactive-border);
		background: var(--interactive-bg);
		color: var(--text);
		font-size: 14px;
		font-weight: 760;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	.userMenuTrigger:hover {
		background: var(--interactive-bg-hover);
		border-color: var(--interactive-border-hover);
	}

	.userMenu {
		position: relative;
	}

	.userMenuPopover {
		position: absolute;
		top: calc(100% + 8px);
		right: 0;
		z-index: 40;
		min-width: 140px;
		padding: 6px;
		border-radius: 12px;
		border: 1px solid var(--interactive-border);
		background: var(--surface-1, var(--panel-bg));
		box-shadow: 0 12px 28px rgba(0, 0, 0, 0.2);
	}

	.userMenuItem {
		appearance: none;
		width: 100%;
		height: 34px;
		border-radius: 8px;
		border: none;
		background: transparent;
		color: var(--text);
		font-size: 13px;
		font-weight: 700;
		text-align: left;
		padding: 0 10px;
		cursor: pointer;
	}

	.userMenuItem:hover:enabled {
		background: var(--interactive-bg-hover);
	}

	.userMenuItem:disabled {
		opacity: 0.65;
		cursor: not-allowed;
	}


</style>
