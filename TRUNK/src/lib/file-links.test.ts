import { describe, expect, it } from 'vitest';
import {
	inferFileType,
	isWithinRoot,
	looksLikeFileLink,
	normalizeHost,
	normalizeRootPath,
	parseFileLink
} from './file-links';

describe('file links', () => {
	it('normalizes UNC and file:// links to one canonical form', () => {
		const expected = {
			host: 'nas',
			path: '/Engineering/Specs/pump spec.pdf',
			unc: '\\\\nas\\Engineering\\Specs\\pump spec.pdf',
			fileName: 'pump spec.pdf'
		};
		expect(parseFileLink('\\\\NAS\\Engineering\\Specs\\pump spec.pdf')).toEqual(expected);
		expect(parseFileLink('//nas/Engineering/Specs/pump spec.pdf')).toEqual(expected);
		expect(parseFileLink('file://nas/Engineering/Specs/pump%20spec.pdf')).toEqual(expected);
		expect(parseFileLink('file:////nas/Engineering//Specs/pump spec.pdf')).toEqual(expected);
	});

	it('rejects traversal, folders, missing shares and invalid names', () => {
		for (const value of [
			'\\\\nas\\share\\..\\secret.pdf',
			'\\\\nas\\share\\.\\file.pdf',
			'\\\\nas\\file.pdf',
			'\\\\nas\\share\\folder\\',
			'\\\\bad_host!\\share\\file.pdf',
			'\\\\nas\\share\\bad:name.pdf',
			'file://nas/share/%E0%A4%A.pdf',
			'https://nas/share/file.pdf'
		])
			expect(parseFileLink(value)).toHaveProperty('error');
	});

	it('tells file links from web links', () => {
		expect(looksLikeFileLink('\\\\nas\\share\\a.pdf')).toBe(true);
		expect(looksLikeFileLink('file://nas/share/a.pdf')).toBe(true);
		expect(looksLikeFileLink('https://example.com')).toBe(false);
	});

	it('normalizes hosts and server folders', () => {
		expect(normalizeHost(' NAS.Example.local ')).toBe('nas.example.local');
		expect(normalizeHost('\\\\nas')).toBeNull();
		expect(normalizeRootPath('')).toBe('/');
		expect(normalizeRootPath('Engineering\\Public\\')).toBe('/Engineering/Public');
		expect(normalizeRootPath('/Engineering/../Finance')).toHaveProperty('error');
	});

	it('keeps paths inside the allowed folder', () => {
		expect(isWithinRoot('/Engineering/Public/a.pdf', '/Engineering/Public')).toBe(true);
		expect(isWithinRoot('/Engineering/PublicOther/a.pdf', '/Engineering/Public')).toBe(false);
		expect(isWithinRoot('/anything.pdf', '/')).toBe(true);
	});

	it('infers file types from extensions', () => {
		expect(inferFileType('/a/report.XLSX')).toBe('excel');
		expect(inferFileType('/a/spec.pdf')).toBe('pdf');
		expect(inferFileType('/a/readme')).toBe('file');
	});
});
