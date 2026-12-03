import { error } from '@sveltejs/kit';
import { SaxesParser } from 'saxes';
const SVG_NS = 'http://www.w3.org/2000/svg';
const tags = new Set([
	'svg',
	'g',
	'path',
	'rect',
	'circle',
	'ellipse',
	'line',
	'polyline',
	'polygon',
	'defs',
	'linearGradient',
	'radialGradient',
	'stop',
	'clipPath',
	'mask',
	'title',
	'desc'
]);
const attributes = new Set([
	'id',
	'viewBox',
	'width',
	'height',
	'x',
	'y',
	'x1',
	'x2',
	'y1',
	'y2',
	'cx',
	'cy',
	'r',
	'rx',
	'ry',
	'd',
	'points',
	'transform',
	'fill',
	'fill-opacity',
	'fill-rule',
	'stroke',
	'stroke-width',
	'stroke-opacity',
	'stroke-linecap',
	'stroke-linejoin',
	'stroke-miterlimit',
	'stroke-dasharray',
	'stroke-dashoffset',
	'opacity',
	'clip-path',
	'clip-rule',
	'mask',
	'maskUnits',
	'maskContentUnits',
	'gradientUnits',
	'gradientTransform',
	'spreadMethod',
	'offset',
	'stop-color',
	'stop-opacity',
	'preserveAspectRatio',
	'vector-effect',
	'color'
]);
const escapeXml = (value: string) =>
	value.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!
	);
const numberList = /^[\d\s.,+eE-]+$/;
const metadataAttribute = /^(?:class|role|(?:data|aria)-[a-z0-9_.-]+)$/;
function validAttribute(name: string, value: string) {
	if (value.length > 16384 || /[\u0000-\u001f\u007f]/.test(value.replace(/[\r\n\t]/g, '')))
		return false;
	if (['fill', 'stroke', 'color', 'stop-color'].includes(name))
		return /^(?:none|currentColor|transparent|[a-zA-Z]{1,30}|#[0-9a-fA-F]{3,8}|(?:rgb|rgba|hsl|hsla)\([\d\s.,%+-]+\)|url\(#[A-Za-z_][\w.-]{0,63}\))$/.test(
			value
		);
	if (['clip-path', 'mask'].includes(name))
		return /^(?:none|url\(#[A-Za-z_][\w.-]{0,63}\))$/.test(value);
	if (name === 'id') return /^[A-Za-z_][\w.-]{0,63}$/.test(value);
	if (name === 'd') return /^[MmZzLlHhVvCcSsQqTtAa\d\s.,+eE-]*$/.test(value);
	if (['transform', 'gradientTransform'].includes(name)) {
		let end = 0,
			count = 0;
		for (const part of value.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\(([^()]*)\)/g)) {
			if (!/^[\s,]*$/.test(value.slice(end, part.index)) || !numberList.test(part[2])) return false;
			end = part.index! + part[0].length;
			count++;
		}
		return count > 0 && !value.slice(end).trim();
	}
	if (['points', 'viewBox', 'stroke-dasharray'].includes(name))
		return value === 'none' || numberList.test(value);
	// Remaining static SVG presentation/numeric attributes: no functions, URLs or CSS.
	return /^[A-Za-z\d\s.,%+_-]{1,120}$/.test(value);
}
/** Rebuild a passive SVG from parsed XML; never store or serve the original source. */
export function sanitizeSvg(source: unknown): string {
	if (typeof source !== 'string' || Buffer.byteLength(source, 'utf8') > 32768 || !source.trim())
		error(400, 'Choose an SVG file up to 32 KiB');
	let output = '',
		depth = 0,
		nodes = 0,
		geometry = false;
	const parser = new SaxesParser({ xmlns: true });
	parser.on('error', () => error(400, `Malformed SVG XML near line ${parser.line}`));
	parser.on('doctype', () => error(400, 'Remove the SVG document type declaration'));
	parser.on('processinginstruction', () => error(400, 'Remove SVG XML processing instructions'));
	parser.on('cdata', () => error(400, 'Remove CDATA sections from the SVG'));
	parser.on('opentag', (tag) => {
		depth++;
		nodes++;
		if (depth > 32) error(400, 'SVG elements can be nested up to 32 levels');
		if (nodes > 512) error(400, 'SVG files can contain up to 512 elements');
		if (tag.prefix || ![SVG_NS, ''].includes(tag.uri))
			error(400, 'The SVG uses an unsupported element namespace');
		if (depth === 1 && tag.local !== 'svg') error(400, 'The root element must be <svg>');
		if (depth > 1 && tag.local === 'svg') error(400, 'Remove nested <svg> elements');
		if (!tags.has(tag.local)) error(400, `Unsupported SVG element <${tag.local.slice(0, 64)}>`);
		const attrs: Record<string, string> = {};
		for (const attr of Object.values(tag.attributes)) {
			if (attr.name === 'xmlns' && attr.value === SVG_NS) continue;
			if (attr.name === 'version' && depth === 1) continue;
			if (attr.name === 'xmlns:xlink' && attr.value === 'http://www.w3.org/1999/xlink') continue;
			// Icons render in isolation and the sanitizer rejects stylesheets and scripts.
			if (!attr.prefix && !attr.uri && metadataAttribute.test(attr.name)) continue;
			if (attr.prefix || attr.uri || !attributes.has(attr.name))
				error(400, `Unsupported SVG attribute "${attr.name.slice(0, 64)}" on <${tag.local}>`);
			if (!validAttribute(attr.name, attr.value))
				error(400, `Unsupported value for the SVG "${attr.name}" attribute on <${tag.local}>`);
			attrs[attr.name] = attr.value;
		}
		if (depth === 1) {
			const dimension = (value: string | undefined) => value?.replace(/px$/, '') ?? '24';
			const box = (attrs.viewBox ?? `0 0 ${dimension(attrs.width)} ${dimension(attrs.height)}`)
				.trim()
				.split(/[\s,]+/)
				.map(Number);
			if (
				box.length !== 4 ||
				box.some((n) => !Number.isFinite(n) || Math.abs(n) > 1000000) ||
				box[2] <= 0 ||
				box[3] <= 0 ||
				box[2] > 16384 ||
				box[3] > 16384
			)
				error(400, 'The SVG needs a valid viewBox or width and height');
			attrs.viewBox = box.join(' ');
			attrs.width = String(box[2]);
			attrs.height = String(box[3]);
			output += `<svg xmlns="${SVG_NS}"`;
		} else {
			output += `<${tag.local}`;
		}
		if (['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(tag.local))
			geometry = true;
		for (const [name, value] of Object.entries(attrs)) output += ` ${name}="${escapeXml(value)}"`;
		output += '>';
	});
	// Descriptive text is unnecessary for decorative category icons; discard it safely.
	let descriptiveDepth = 0;
	parser.on('text', (value) => {
		if (value.trim() && !descriptiveDepth)
			error(400, 'Convert visible text to paths before exporting the SVG');
	});
	// Track descriptions without permitting text in arbitrary SVG elements.
	const stack: string[] = [];
	parser.on('opentagstart', (tag) => {
		stack.push(tag.name);
		if (tag.name === 'title' || tag.name === 'desc') descriptiveDepth++;
	});
	// Close normalized elements and track descriptive text.
	parser.on('closetag', (tag) => {
		output += `</${tag.local}>`;
		depth--;
		const name = stack.pop();
		if (name === 'title' || name === 'desc') descriptiveDepth--;
	});
	parser.write(source).close();
	if (!geometry) error(400, 'Add at least one path or shape to the SVG');
	if (Buffer.byteLength(output, 'utf8') > 32768)
		error(400, 'SVG exceeds 32 KiB after normalization');
	return output;
}
