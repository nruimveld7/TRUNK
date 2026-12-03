import { describe, expect, it } from 'vitest';
import { sanitizeBackgroundHtml } from './portal-html';

describe('publisher HTML backgrounds', () => {
	it('keeps formatted HTML fragments and CSS animations and supports reduced motion', () => {
		const html = sanitizeBackgroundHtml(
			Buffer.from(`
				<style>
					.reading { display: grid; background: linear-gradient(90deg, #123, #456); }
					.bar { animation: fill 1s ease-out; }
					@keyframes fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
				</style>
				<div class="reading"><strong>72 &amp; rising</strong><div class="bar" style="width:72%"></div></div>
			`)
		);
		expect(html).toContain('<strong>72 &amp; rising</strong>');
		expect(html).toContain('style="width:72%;"');
		expect(html).toContain('@keyframes fill{from{transform:scaleX(0);}to{transform:scaleX(1);}}');
		expect(html).toContain('linear-gradient(90deg, #123, #456)');
		expect(html).toContain('prefers-reduced-motion:reduce');
	});

	it('drops active elements, resource URLs, and unapproved CSS', () => {
		const html = sanitizeBackgroundHtml(
			Buffer.from(`
				<base href="https://publisher.example/">
				<meta http-equiv="refresh" content="0;url=/away">
				<link rel="stylesheet" href="/remote.css">
				<style>
					@import "/import.css";
					.card { background: url(/image); color: #123; }
					.bad { --image: image-set("/image" 1x); }
				</style>
				<div class="card" onclick="run()"><script>run()</script>
					<img src="/image" /><a href="/away">Navigate</a><form action="/submit"></form>
					<iframe src="/frame"></iframe><svg><foreignObject>Hidden</foreignObject></svg>
					<span style="background: url(/inline); opacity: .5">&lt;iframe&gt;</span>
				</div>
			`)
		);
		expect(html).toContain('.card{color:#123;}');
		expect(html).toContain('<span style="opacity:.5;">&lt;iframe&gt;</span>');
		for (const forbidden of [
			'publisher.example',
			'http-equiv',
			'stylesheet',
			'@import',
			'url(',
			'image-set(',
			'onclick',
			'run()',
			'<script',
			'<img',
			'<a ',
			'<form',
			'<iframe',
			'<svg'
		])
			expect(html).not.toContain(forbidden);
	});

	it('rejects PHP source and invalid UTF-8', () => {
		expect(() => sanitizeBackgroundHtml(Buffer.from('<?php echo "Hello"; ?>'))).toThrow(
			'rendered HTML'
		);
		expect(() => sanitizeBackgroundHtml(Buffer.from([0xff]))).toThrow();
	});
});
