import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyStoredTheme, buildModeOverrides, normalizeStoredTheme } from './theme';
afterEach(() => vi.unstubAllGlobals());
describe('portal card fallback theme', () => {
	it('normalizes and applies independent light and dark portal fallback colors', () => {
		const setProperty = vi.fn();
		vi.stubGlobal('document', { documentElement: { style: { setProperty } } });
		applyStoredTheme(
			JSON.stringify({ dark: { cardBackground: '#123456' }, light: { cardBackground: '#abcdef' } })
		);
		expect(setProperty).toHaveBeenCalledWith('--theme-dark-card-background-fallback', '#123456');
		expect(setProperty).toHaveBeenCalledWith('--theme-light-card-background-fallback', '#abcdef');
	});
	it('uses the default for existing themes and rejects non-color values', () => {
		const setProperty = vi.fn();
		vi.stubGlobal('document', { documentElement: { style: { setProperty } } });
		applyStoredTheme(
			JSON.stringify({ dark: { cardBackground: 'url(https://example.com)' }, light: {} })
		);
		expect(setProperty).toHaveBeenCalledWith('--theme-dark-card-background-fallback', '#394454');
		expect(setProperty).toHaveBeenCalledWith('--theme-light-card-background-fallback', '#b8c2d0');
	});
});

describe('portal card appearance', () => {
	it('preserves card colors through save and applies the same colors in the preview and on load', () => {
		const cardColors = [
			['cardTitleColor', 'card-title-color'],
			['cardDescriptionColor', 'card-description-color'],
			['cardCaptionBackground', 'card-caption-background'],
			['cardIconColor', 'card-icon-color'],
			['cardIconBackground', 'card-icon-background'],
			['cardActionColor', 'card-action-color'],
			['cardActionBackground', 'card-action-background'],
			['cardPinnedColor', 'card-pinned-color']
		] as const;
		const color = (index: number, offset: number) =>
			`#${(index + offset).toString(16).padStart(6, '0')}`;
		const saved = normalizeStoredTheme({
			dark: Object.fromEntries(cardColors.map(([key], index) => [key, color(index, 0x112233)])),
			light: Object.fromEntries(cardColors.map(([key], index) => [key, color(index, 0xaabbcc)]))
		});
		const setProperty = vi.fn();
		vi.stubGlobal('document', { documentElement: { style: { setProperty } } });
		applyStoredTheme(JSON.stringify(saved));

		for (const [mode, offset] of [['dark', 0x112233], ['light', 0xaabbcc]] as const) {
			const preview = buildModeOverrides(mode, saved[mode]);
			cardColors.forEach(([key, token], index) => {
				const cssVar = `--theme-${mode}-${token}`;
				expect(saved[mode][key]).toBe(color(index, offset));
				expect(preview[cssVar]).toBe(saved[mode][key]);
				expect(setProperty).toHaveBeenCalledWith(cssVar, saved[mode][key]);
			});
		}
	});

	it('keeps the original card palette for older themes and invalid values', () => {
		const saved = normalizeStoredTheme({
			dark: { cardCaptionBackground: 'var(--unsafe)' },
			light: {}
		});
		for (const mode of ['dark', 'light'] as const) {
			expect(saved[mode]).toMatchObject({
				cardTitleColor: '#ffffff',
				cardDescriptionColor: '#d4d5dd',
				cardCaptionBackground: '#090b10',
				cardIconColor: '#ffffff',
				cardIconBackground: '#141821',
				cardActionColor: '#e0e2e6',
				cardActionBackground: '#11151b',
				cardPinnedColor: '#ffb8ca'
			});
		}
	});
});
