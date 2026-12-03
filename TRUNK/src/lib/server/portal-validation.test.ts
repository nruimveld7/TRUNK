import { describe, it, expect } from 'vitest';
import {
	appInput,
	destination,
	integrationEndpoint,
	imageType,
	parseStatus,
	personalApplicationInput,
	versionToken
} from './portal-validation';
import { isPublicAddress, isPrivateAddress } from './portal-network';
describe('portal validation', () => {
	it('restricts destinations and integration endpoints', () => {
		expect(destination('https://example.com/app')).toBe('https://example.com/app');
		for (const u of ['javascript:alert(1)', 'file:///etc/passwd', 'https://user:pass@example.com'])
			expect(() => destination(u)).toThrow();
		expect(
			integrationEndpoint('https://publisher.test/reports/trunk-status.json', 'status').href
		).toBe('https://publisher.test/reports/trunk-status.json');
		for (const u of [
			'//internal/trunk-status.json',
			'https://other.test/status',
			'https://a@foo.test/trunk-status.json',
			'https://foo.test/trunk-status.json#',
			'https://foo.test/trunk-status.json?',
			'https://foo.test/reports/not-trunk-status.json',
			'https://foo.test/trunk-status.json/other'
		])
			expect(() => integrationEndpoint(u, 'status')).toThrow();
	});
	it('validates card fields instead of trusting browser inputs', () => {
		const card = {
			name: 'App',
			description: '',
			url: 'https://example.com',
			categoryId: 1,
			color: '#394454',
			bgMode: 'color',
			statusApi: false
		};
		expect(appInput(card).statusPath).toBe('');
		const statusPhp = 'https://publisher.test/reports/trunk-status.php';
		expect(appInput({ ...card, statusApi: true, statusPath: statusPhp }).statusPath).toBe(
			statusPhp
		);
		const backgroundPath = 'http://172.28.69.33/hotmill/CTSBandingReport/trunk-bg.png';
		expect(appInput({ ...card, bgMode: 'api', backgroundPath }).backgroundPath).toBe(
			backgroundPath
		);
		const htmlPath = 'https://publisher.test/trunk-bg.html';
		expect(appInput({ ...card, bgMode: 'api', backgroundPath: htmlPath }).backgroundPath).toBe(
			htmlPath
		);
		const phpPath = 'https://publisher.test/trunk-bg.php';
		expect(appInput({ ...card, bgMode: 'api', backgroundPath: phpPath }).backgroundPath).toBe(
			phpPath
		);
		for (const changed of [
			{ categoryId: -1 },
			{ name: ' ' },
			{ name: 'a'.repeat(49) },
			{ bgMode: 'svg' },
			{ color: 'red' },
			{ statusApi: 'true' },
			{ statusApi: true },
			{ bgMode: 'api', backgroundPath: 'https://publisher.test/photo.png' }
		])
			expect(() => appInput({ ...card, ...changed })).toThrow();
	});
	it('accepts only the supported personal link fields and safe destinations and colors', () => {
		const link = { name: '  Tools  ', url: 'https://example.com', color: '#394454' };
		expect(personalApplicationInput({ ...link, statusApi: true, bgMode: 'api' })).toEqual({
			name: 'Tools',
			url: 'https://example.com/',
			color: '#394454',
			fileType: null
		});
		for (const fields of [
			{ name: ' ' },
			{ name: 'x'.repeat(49) },
			{ url: 'javascript:alert(1)' },
			{ url: 'https://user:pass@example.com' },
			{ url: 'https://example.com/' + 'é'.repeat(400) },
			{ color: 'url(https://example.com/image)' },
			{ color: ['#394454'] }
		]) {
			expect(() => personalApplicationInput({ ...link, ...fields })).toThrow();
		}
	});
	it('rejects private, special, mapped and translated addresses by default', () => {
		for (const ip of [
			'127.0.0.1',
			'10.1.2.3',
			'172.16.1.2',
			'192.168.1.1',
			'169.254.169.254',
			'168.63.129.16',
			'100.64.1.1',
			'224.0.0.1',
			'0.0.0.0',
			'::',
			'::1',
			'::ffff:127.0.0.1',
			'64:ff9b::7f00:1',
			'fc00::1',
			'fe80::1',
			'2001:db8::1',
			'2002:7f00:1::'
		])
			expect(isPublicAddress(ip), ip).toBe(false);
		for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111'])
			expect(isPublicAddress(ip), ip).toBe(true);
		expect(isPrivateAddress('10.1.2.3')).toBe(true);
		expect(isPrivateAddress('127.0.0.1')).toBe(false);
		expect(isPrivateAddress('169.254.169.254')).toBe(false);
		expect(isPrivateAddress('fd00:ec2::254')).toBe(false);
		expect(isPrivateAddress('fd00:ec2:0:0:0:0:0:254')).toBe(false);
	});
	it('accepts only bounded raster image formats and status contracts', () => {
		expect(imageType(Buffer.from('89504e470d0a1a0a00000000', 'hex'))).toBe('image/png');
		expect(() => imageType(Buffer.from('<svg>unsafe</svg>'))).toThrow();
		expect(() => imageType(Buffer.alloc(3 * 1024 * 1024 + 1))).toThrow();
		expect(
			parseStatus(
				Buffer.from(
					JSON.stringify({
						status: 'operational',
						message: 'OK',
						updatedAt: '2026-11-02T12:00:00Z'
					})
				)
			).status
		).toBe('operational');
		for (const status of ['offline', 'unknown']) {
			expect(
				parseStatus(
					Buffer.from(JSON.stringify({ status, message: 'Unavailable', updatedAt: '2026-11-02' }))
				).status
			).toBe('offline');
		}
		for (const status of [
			{ status: 'bad', message: 'OK', updatedAt: '2026-11-02' },
			{ status: 'degraded', message: 'oops' },
			{ status: 'unknown', message: [], updatedAt: 'bad' }
		])
			expect(() => parseStatus(Buffer.from(JSON.stringify(status)))).toThrow();
	});
});

describe('card versions', () => {
	it('accepts canonical hexadecimal rowversions and rejects control characters', () => {
		expect(versionToken('0x0000000000000abc')).toBe('0x0000000000000ABC');
		for (const token of [
			null,
			123,
			'',
			String.fromCharCode(0, 0, 0, 0, 0, 0, 7, 35),
			'0x123',
			' 0x0000000000000001'
		])
			expect(() => versionToken(token)).toThrow();
	});
});
