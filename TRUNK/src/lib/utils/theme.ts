function normalizeHex(value: unknown, fallback = '#c8102e'): string {
	if (typeof value !== 'string') return fallback;
	const trimmed = value.trim();
	if (/^#([0-9a-f]{6})$/i.test(trimmed)) return trimmed.toLowerCase();
	return fallback;
}

export type ThemeMode = 'dark' | 'light';

export const cardBackgroundDefaults: Record<ThemeMode, string> = {
	dark: '#394454',
	light: '#b8c2d0'
};

const cardColorDefaults = {
	cardTitleColor: '#ffffff',
	cardDescriptionColor: '#d4d5dd',
	cardCaptionBackground: '#090b10',
	cardIconColor: '#ffffff',
	cardIconBackground: '#141821',
	cardActionColor: '#e0e2e6',
	cardActionBackground: '#11151b',
	cardPinnedColor: '#ffb8ca'
};

type CardColors = typeof cardColorDefaults;

export type ThemeDraft = CardColors & {
	background: string;
	text: string;
	accent: string;
	pageBorderColor: string;
	primaryGradient1: string;
	primaryGradient2: string;
	secondaryGradient1: string;
	secondaryGradient2: string;
	canvasColor: string;
	cardBackground: string;
	canvasAccent: string;
	nodeBackground: string;
	nodeBorder: string;
	nodeConnections: string;
	nodeText: string;
	controlsBackground: string;
	controlsText: string;
};

type StoredThemeMode = ThemeDraft & { placeholder: string };

export const themeDefaults: Record<ThemeMode, ThemeDraft> = {
	dark: {
		...cardColorDefaults,
		background: '#07080b',
		text: '#ffffff',
		accent: '#c8102e',
		pageBorderColor: '#292a30',
		primaryGradient1: '#7a1b2c',
		primaryGradient2: '#2d1118',
		secondaryGradient1: '#361219',
		secondaryGradient2: '#0c0e12',
		canvasColor: '#0b0d12',
		cardBackground: cardBackgroundDefaults.dark,
		canvasAccent: '#c8102e',
		nodeBackground: '#161a22',
		nodeBorder: '#292a30',
		nodeConnections: '#c8102e',
		nodeText: '#ffffff',
		controlsBackground: '#161a22',
		controlsText: '#ffffff'
	},
	light: {
		...cardColorDefaults,
		background: '#f2f3f5',
		text: '#000000',
		accent: '#c8102e',
		pageBorderColor: '#bbbec6',
		primaryGradient1: '#f4d7dd',
		primaryGradient2: '#f8f9fb',
		secondaryGradient1: '#faeef0',
		secondaryGradient2: '#f5f6f8',
		canvasColor: '#edf0f4',
		cardBackground: cardBackgroundDefaults.light,
		canvasAccent: '#c8102e',
		nodeBackground: '#f5f6f8',
		nodeBorder: '#bbbec6',
		nodeConnections: '#c8102e',
		nodeText: '#000000',
		controlsBackground: '#f5f6f8',
		controlsText: '#000000'
	}
};

export function normalizeCardColors(candidate: Record<string, unknown>): CardColors {
	return {
		cardTitleColor: normalizeHex(candidate.cardTitleColor, cardColorDefaults.cardTitleColor),
		cardDescriptionColor: normalizeHex(
			candidate.cardDescriptionColor,
			cardColorDefaults.cardDescriptionColor
		),
		cardCaptionBackground: normalizeHex(
			candidate.cardCaptionBackground,
			cardColorDefaults.cardCaptionBackground
		),
		cardIconColor: normalizeHex(candidate.cardIconColor, cardColorDefaults.cardIconColor),
		cardIconBackground: normalizeHex(
			candidate.cardIconBackground,
			cardColorDefaults.cardIconBackground
		),
		cardActionColor: normalizeHex(candidate.cardActionColor, cardColorDefaults.cardActionColor),
		cardActionBackground: normalizeHex(
			candidate.cardActionBackground,
			cardColorDefaults.cardActionBackground
		),
		cardPinnedColor: normalizeHex(candidate.cardPinnedColor, cardColorDefaults.cardPinnedColor)
	};
}

function normalizeThemeMode(mode: ThemeMode, value: unknown): StoredThemeMode {
	const candidate = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
	const defaults = themeDefaults[mode];
	const canvasAccent = normalizeHex(
		candidate.canvasAccent ?? candidate.placeholder ?? candidate.placeholderColor3,
		defaults.canvasAccent
	);
	const nodeConnections = normalizeHex(candidate.nodeConnections, canvasAccent);

	return {
		...normalizeCardColors(candidate),
		background: normalizeHex(candidate.background, defaults.background),
		text: normalizeHex(candidate.text, defaults.text),
		accent: normalizeHex(candidate.accent, defaults.accent),
		pageBorderColor: normalizeHex(
			candidate.pageBorderColor ?? candidate.borderColor,
			defaults.pageBorderColor
		),
		primaryGradient1: normalizeHex(candidate.primaryGradient1, defaults.primaryGradient1),
		primaryGradient2: normalizeHex(candidate.primaryGradient2, defaults.primaryGradient2),
		secondaryGradient1: normalizeHex(candidate.secondaryGradient1, defaults.secondaryGradient1),
		secondaryGradient2: normalizeHex(candidate.secondaryGradient2, defaults.secondaryGradient2),
		canvasColor: normalizeHex(
			candidate.canvasColor ?? candidate.placeholderColor2,
			defaults.canvasColor
		),
		cardBackground: normalizeHex(candidate.cardBackground, defaults.cardBackground),
		canvasAccent,
		nodeBackground: normalizeHex(
			candidate.nodeBackground ?? candidate.placeholderColor1,
			defaults.nodeBackground
		),
		nodeBorder: normalizeHex(
			candidate.nodeBorder ?? candidate.placeholderColor4 ?? candidate.pageBorderColor,
			defaults.nodeBorder
		),
		nodeConnections,
		nodeText: normalizeHex(candidate.nodeText ?? candidate.text, defaults.nodeText),
		controlsBackground: normalizeHex(candidate.controlsBackground, defaults.controlsBackground),
		controlsText: normalizeHex(candidate.controlsText, defaults.controlsText),
		placeholder: canvasAccent
	};
}

export function normalizeStoredTheme(value: unknown): Record<ThemeMode, StoredThemeMode> {
	const candidate = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
	return {
		dark: normalizeThemeMode('dark', candidate.dark),
		light: normalizeThemeMode('light', candidate.light)
	};
}

export function normalizeHexColor(value: string, fallback: string): string {
	const trimmed = value.trim().toLowerCase();
	const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
	if (hexMatch) {
		const hexValue = hexMatch[1];
		if (hexValue.length === 3) {
			return `#${hexValue
				.split('')
				.map((part) => `${part}${part}`)
				.join('')}`;
		}
		return `#${hexValue}`;
	}

	const rgbMatch = /^rgba?\(([^)]+)\)$/i.exec(trimmed);
	if (rgbMatch) {
		const channels = rgbMatch[1]
			.split(',')
			.slice(0, 3)
			.map((segment) => Number(segment.trim()))
			.filter((segment) => Number.isFinite(segment));
		if (channels.length === 3) {
			return `#${channels
				.map((channel) => {
					const clamped = Math.max(0, Math.min(255, Math.round(channel)));
					return clamped.toString(16).padStart(2, '0');
				})
				.join('')}`;
		}
	}

	return fallback;
}

function hexToRgb(color: string): { r: number; g: number; b: number } {
	const normalized = normalizeHexColor(color, '#000000').slice(1);
	return {
		r: Number.parseInt(normalized.slice(0, 2), 16),
		g: Number.parseInt(normalized.slice(2, 4), 16),
		b: Number.parseInt(normalized.slice(4, 6), 16)
	};
}

function rgbToHex(r: number, g: number, b: number): string {
	return `#${[r, g, b]
		.map((value) =>
			Math.max(0, Math.min(255, Math.round(value)))
				.toString(16)
				.padStart(2, '0')
		)
		.join('')}`;
}

function mixColors(base: string, mixWith: string, weight: number): string {
	const left = hexToRgb(base);
	const right = hexToRgb(mixWith);
	const safeWeight = Math.max(0, Math.min(1, weight));
	return rgbToHex(
		left.r * (1 - safeWeight) + right.r * safeWeight,
		left.g * (1 - safeWeight) + right.g * safeWeight,
		left.b * (1 - safeWeight) + right.b * safeWeight
	);
}

function rgba(color: string, alpha: number): string {
	const { r, g, b } = hexToRgb(color);
	const safeAlpha = Math.max(0, Math.min(1, alpha));
	return `rgba(${r}, ${g}, ${b}, ${safeAlpha.toFixed(2)})`;
}
export function buildModeOverrides(mode: ThemeMode, theme: ThemeDraft): Record<string, string> {
	const defaults = themeDefaults[mode];
	const background = normalizeHexColor(theme.background, defaults.background);
	const text = normalizeHexColor(theme.text, defaults.text);
	const accent = normalizeHexColor(theme.accent, defaults.accent);
	const pageBorderColor = normalizeHexColor(theme.pageBorderColor, defaults.pageBorderColor);
	const headerGradientFrom = normalizeHexColor(theme.primaryGradient1, defaults.primaryGradient1);
	const headerGradientTo = normalizeHexColor(theme.primaryGradient2, defaults.primaryGradient2);
	const modalGradientFrom = normalizeHexColor(
		theme.secondaryGradient1,
		defaults.secondaryGradient1
	);
	const modalGradientTo = normalizeHexColor(theme.secondaryGradient2, defaults.secondaryGradient2);
	const popoverGradientFrom = modalGradientFrom;
	const popoverGradientTo = modalGradientTo;
	const primaryGradientFrom = headerGradientFrom;
	const primaryGradientTo = headerGradientTo;
	const surface = mixColors(background, '#ffffff', mode === 'dark' ? 0.14 : 0.08);
	const canvasBackground = normalizeHexColor(theme.canvasColor, defaults.canvasColor);
	const canvasAccent = normalizeHexColor(theme.canvasAccent, defaults.canvasAccent);
	const nodeBackground = normalizeHexColor(theme.nodeBackground, defaults.nodeBackground);
	const nodeBorder = normalizeHexColor(theme.nodeBorder, defaults.nodeBorder);
	const nodeConnections = normalizeHexColor(theme.nodeConnections, defaults.nodeConnections);
	const nodeText = normalizeHexColor(theme.nodeText, defaults.nodeText);
	const controlsBackground = normalizeHexColor(
		theme.controlsBackground,
		defaults.controlsBackground
	);
	const controlsText = normalizeHexColor(theme.controlsText, defaults.controlsText);
	const border = pageBorderColor;
	const isDark = mode === 'dark';
	const headerGradientBottom = mixColors(nodeBackground, '#000000', isDark ? 0.24 : 0.12);
	const teamCellColor = mixColors(nodeBackground, '#000000', isDark ? 0.32 : 0.16);

	const bgWeight1 = isDark ? 0.08 : 0.06;
	const bgWeight2 = isDark ? 0.15 : 0.12;
	const surfaceAlpha0 = isDark ? 0.78 : 0.78;
	const surfaceAlpha1 = isDark ? 0.82 : 0.84;
	const surfaceAlpha2 = isDark ? 0.88 : 0.9;
	const textAlpha = isDark ? 0.92 : 0.86;
	const mutedAlpha = isDark ? 0.72 : 0.6;
	const faintAlpha = isDark ? 0.56 : 0.45;
	const todayAlpha = isDark ? 0.24 : 0.2;
	const interactiveHoverAlpha = isDark ? 0.5 : 0.45;
	const cellActiveAlpha = isDark ? 0.18 : 0.16;
	const panelAlpha = isDark ? 0.04 : 0.68;
	const tableHeaderAlpha = isDark ? 0.06 : 0.04;
	const inputAlpha = isDark ? 0.04 : 0.95;
	const backdropAlpha = isDark ? 0.52 : 0.22;
	const scrollTrackAlpha = isDark ? 0.04 : 0.08;
	const scrollThumbAlpha = isDark ? 0.3 : 0.34;
	const scrollThumbHoverAlpha = isDark ? 0.42 : 0.44;

	return {
		[`--theme-${mode}-bg-0`]: background,
		[`--theme-${mode}-bg-1`]: mixColors(background, '#ffffff', bgWeight1),
		[`--theme-${mode}-bg-2`]: mixColors(background, '#ffffff', bgWeight2),
		[`--theme-${mode}-surface-0`]: rgba(surface, surfaceAlpha0),
		[`--theme-${mode}-surface-1`]: rgba(surface, surfaceAlpha1),
		[`--theme-${mode}-surface-2`]: rgba(surface, surfaceAlpha2),
		[`--theme-${mode}-text`]: rgba(text, textAlpha),
		[`--theme-${mode}-muted`]: rgba(text, mutedAlpha),
		[`--theme-${mode}-faint`]: rgba(text, faintAlpha),
		[`--theme-${mode}-grid-1`]: rgba(text, isDark ? 0.11 : 0.12),
		[`--theme-${mode}-grid-2`]: rgba(text, isDark ? 0.06 : 0.08),
		[`--theme-${mode}-accent`]: accent,
		[`--theme-${mode}-accent-1`]: rgba(accent, 0.62),
		[`--theme-${mode}-accent-2`]: rgba(accent, 0.3),
		[`--theme-${mode}-accent-3`]: rgba(accent, 0.15),
		[`--theme-${mode}-canvas-background`]: canvasBackground,
		[`--theme-${mode}-card-background-fallback`]: theme.cardBackground,
		[`--theme-${mode}-card-title-color`]: theme.cardTitleColor,
		[`--theme-${mode}-card-description-color`]: theme.cardDescriptionColor,
		[`--theme-${mode}-card-caption-background`]: theme.cardCaptionBackground,
		[`--theme-${mode}-card-icon-color`]: theme.cardIconColor,
		[`--theme-${mode}-card-icon-background`]: theme.cardIconBackground,
		[`--theme-${mode}-card-action-color`]: theme.cardActionColor,
		[`--theme-${mode}-card-action-background`]: theme.cardActionBackground,
		[`--theme-${mode}-card-pinned-color`]: theme.cardPinnedColor,
		[`--theme-${mode}-canvas-accent`]: canvasAccent,
		[`--theme-${mode}-canvas-accent-1`]: rgba(canvasAccent, 0.62),
		[`--theme-${mode}-canvas-accent-2`]: rgba(canvasAccent, 0.3),
		[`--theme-${mode}-node-background`]: nodeBackground,
		[`--theme-${mode}-node-border`]: nodeBorder,
		[`--theme-${mode}-node-connection`]: nodeConnections,
		[`--theme-${mode}-node-text`]: rgba(nodeText, textAlpha),
		[`--theme-${mode}-controls-background`]: controlsBackground,
		[`--theme-${mode}-controls-text`]: rgba(controlsText, textAlpha),
		[`--theme-${mode}-placeholder-color-3`]: rgba(canvasAccent, todayAlpha),
		[`--theme-${mode}-placeholder-color-3-strong`]: rgba(canvasAccent, 0.33),
		[`--theme-${mode}-focus-ring`]: `0 0 0 3px ${rgba(accent, 0.22)}`,
		[`--theme-${mode}-interactive-bg`]: isDark ? rgba('#ffffff', 0.06) : rgba('#ffffff', 0.72),
		[`--theme-${mode}-interactive-bg-hover`]: isDark ? rgba('#ffffff', 0.09) : rgba('#ffffff', 0.9),
		[`--theme-${mode}-interactive-border`]: isDark ? rgba('#ffffff', 0.14) : rgba('#000000', 0.14),
		[`--theme-${mode}-interactive-border-hover`]: rgba(accent, interactiveHoverAlpha),
		[`--theme-${mode}-team-cell-hover`]: rgba(canvasAccent, 0.12),
		[`--theme-${mode}-team-cell-active`]: rgba(canvasAccent, cellActiveAlpha),
		[`--theme-${mode}-modal-backdrop`]: rgba('#000000', backdropAlpha),
		[`--theme-${mode}-modal-border`]: isDark ? rgba(border, 0.38) : rgba(border, 0.3),
		[`--theme-${mode}-panel-bg`]: rgba('#ffffff', panelAlpha),
		[`--theme-${mode}-table-header-bg`]: isDark
			? rgba('#ffffff', tableHeaderAlpha)
			: rgba('#000000', tableHeaderAlpha),
		[`--theme-${mode}-input-bg`]: rgba('#ffffff', inputAlpha),
		[`--theme-${mode}-scrollbar-track-bg`]: isDark
			? rgba('#ffffff', scrollTrackAlpha)
			: rgba('#000000', scrollTrackAlpha),
		[`--theme-${mode}-scrollbar-thumb-bg`]: rgba(accent, scrollThumbAlpha),
		[`--theme-${mode}-scrollbar-thumb-bg-hover`]: rgba(accent, scrollThumbHoverAlpha),
		[`--theme-${mode}-border-color`]: border,
		[`--theme-${mode}-border-accent-soft`]: rgba(border, 0.26),
		[`--theme-${mode}-border-accent-medium`]: rgba(border, 0.42),
		[`--theme-${mode}-border-accent-strong`]: rgba(border, 0.55),
		[`--theme-${mode}-border-accent-focus`]: rgba(border, 0.72),
		[`--theme-${mode}-placeholder-color-1`]: rgba(nodeBackground, 1),
		[`--theme-${mode}-placeholder-color-2`]: rgba(canvasBackground, 1),
		[`--theme-${mode}-placeholder-color-4`]: rgba(nodeBorder, 1),
		[`--theme-${mode}-table-header-gradient-start`]: rgba(nodeBackground, 1),
		[`--theme-${mode}-table-header-gradient-end`]: rgba(headerGradientBottom, 1),
		[`--theme-${mode}-table-team-cell-bg`]: rgba(teamCellColor, 1),
		[`--theme-${mode}-gradient-header-start`]: headerGradientFrom,
		[`--theme-${mode}-gradient-header-end`]: headerGradientTo,
		[`--theme-${mode}-gradient-modal-start`]: modalGradientFrom,
		[`--theme-${mode}-gradient-modal-end`]: modalGradientTo,
		[`--theme-${mode}-gradient-popover-start`]: popoverGradientFrom,
		[`--theme-${mode}-gradient-popover-end`]: popoverGradientTo,
		[`--theme-${mode}-gradient-primary-start`]: primaryGradientFrom,
		[`--theme-${mode}-gradient-primary-end`]: primaryGradientTo
	};
}

export function applyStoredTheme(json: string | null | undefined) {
	if (typeof document === 'undefined') return;
	let parsed: unknown = {};
	try {
		parsed = JSON.parse(json ?? '{}');
	} catch {}
	const themes = normalizeStoredTheme(parsed);
	for (const [key, value] of Object.entries({
		...buildModeOverrides('dark', themes.dark),
		...buildModeOverrides('light', themes.light)
	}))
		document.documentElement.style.setProperty(key, value);
}
