import { describe, it, expect } from 'vitest';
import { sanitizeSvg } from './portal-svg';
const svg = (body: string, attrs = '') =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" ${attrs}>${body}</svg>`;
describe('shared SVG registry validation', () => {
	it('rebuilds static paths, transforms and local paint references', () => {
		const clean = sanitizeSvg(
			'<?xml version="1.0"?>' +
				svg(
					'<title>Example &amp; icon</title><defs><linearGradient id="a"><stop offset="0%" stop-color="#fff"/></linearGradient></defs><g transform="translate(1 2)"><path d="M0 0 L20 20" stroke="currentColor" fill="url(#a)"/></g>'
				)
		);
		expect(clean).toContain('width="24"');
		expect(clean).toContain('fill="url(#a)"');
		expect(clean).not.toContain('<?xml');
		expect(clean).not.toContain('Example');
	});
	it('discards export metadata while preserving the artwork', () => {
		const expected = svg('<g transform="translate(1 2)"><path d="M0 0 L20 20"/></g>');
		const exported = svg(
			'<g data-name="Group 1" class="layer" transform="translate(1 2)"><path d="M0 0 L20 20" data-name="&lt;path&gt;"/></g>',
			'role="img" aria-label="Desk"'
		);
		expect(sanitizeSvg(exported)).toBe(sanitizeSvg(expected));
	});
	it('identifies unsupported markup, values and malformed XML', () => {
		const failures = [
			[
				svg('<path d="M0 0" data-name="Shape" style="fill:red"/>'),
				'Unsupported SVG attribute "style" on <path>'
			],
			[svg('<image/>'), 'Unsupported SVG element <image>'],
			[
				svg('<path d="M0 0" fill="url(https://example.test/image)"/>'),
				'Unsupported value for the SVG "fill" attribute on <path>'
			],
			[svg('<path d="M0 0">'), 'Malformed SVG XML near line 1']
		];
		for (const [source, message] of failures) {
			expect(() => sanitizeSvg(source)).toThrow(
				expect.objectContaining({ status: 400, body: { message } })
			);
		}
	});
	it('rejects active elements, handlers, CSS and external or embedded resources', () => {
		for (const content of [
			'<script>alert(1)</script><path d="M0 0"/>',
			'<foreignObject><div>hello</div></foreignObject>',
			'<image href="https://evil.test/a.svg"/>',
			'<use href="#self"/>',
			'<style>path{fill:red}</style>',
			'<path d="M0 0" onload="alert(1)"/>',
			'<path d="M0 0" style="fill:url(https://evil.test)"/>',
			'<path d="M0 0" transform="translate(0)' + ' '.repeat(10000) + 'bad"/>',
			'<path d="M0 0" fill="url(https://evil.test/a)"/>',
			'<path d="M0 0" fill="url(data:text/html,test)"/>',
			'<a href="javascript:alert(1)"><path d="M0 0"/></a>',
			'<animate attributeName="href" values="javascript:alert(1)"/>',
			'<path xmlns="http://www.w3.org/1999/xhtml" d="M0 0"/>',
			'<path d="M0 0" stroke="&#106;avascript:alert(1)"/>'
		])
			expect(() => sanitizeSvg(svg(content)), content).toThrow();
	});
	it('rejects doctypes, entities, malformed XML, excessive size and nesting', () => {
		for (const content of [
			'<!DOCTYPE svg [<!ENTITY x "test">]>' + svg('<path d="M0 0"/>'),
			'<?evil command?>' + svg('<path d="M0 0"/>'),
			svg('<path d="M0 0">'),
			svg('<path d="M0 0"/>', 'viewBox="bad"'),
			svg('<g>'.repeat(40) + '<path d="M0 0"/>' + '</g>'.repeat(40)),
			svg('<path d="M0 0"/>'.repeat(513)),
			svg('<path d="M0 0"/>', 'viewBox="0 0 999999 24"'),
			'a'.repeat(32769),
			'<svg/>',
			svg('<text>hello</text>')
		])
			expect(() => sanitizeSvg(content)).toThrow();
	});
	it('supports dimensional SVGs without viewBox and escapes attributes on output', () => {
		const clean = sanitizeSvg(
			'<svg width="32px" height="16px"><rect width="32" height="16" fill="black"/></svg>'
		);
		expect(clean).toContain('viewBox="0 0 32 16"');
		expect(clean).toContain('xmlns="http://www.w3.org/2000/svg"');
	});
});
