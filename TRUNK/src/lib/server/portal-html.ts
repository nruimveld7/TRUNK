import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import postcss, { type ChildNode } from 'postcss';

const htmlTags = new Set(
	'div section article header footer main span p h1 h2 h3 h4 h5 h6 strong em b i small mark s sub sup abbr time br hr ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td pre code meter progress'.split(
		' '
	)
);
const voidTags = new Set(['br', 'hr', 'col']);
const textAttributes = new Set([
	'class',
	'id',
	'title',
	'lang',
	'dir',
	'role',
	'aria-label',
	'aria-hidden'
]);
const cssProperties = [
	/^(?:color|opacity|display|position|top|right|bottom|left|z-index|visibility|isolation)$/,
	/^(?:inset|margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?$/,
	/^(?:overflow(?:-[xy])?|(?:min-|max-)?(?:width|height)|aspect-ratio|box-sizing)$/,
	/^(?:(?:row-|column-)?gap|order|flex(?:-(?:direction|wrap|flow|grow|shrink|basis))?)$/,
	/^(?:grid(?:-(?:template(?:-columns|-rows|-areas)?|auto-(?:columns|rows|flow)|(?:column|row)(?:-start|-end)?|area))?|(?:align|justify|place)-(?:items|content|self))$/,
	/^(?:background(?:-(?:color|image|size|position|repeat))?|box-shadow)$/,
	/^border(?:-(?:top|right|bottom|left))?(?:-(?:color|width|style|radius|collapse|spacing))?$/,
	/^(?:font(?:-(?:family|size|stretch|style|weight|variant(?:-numeric)?))?|line-height|letter-spacing|white-space|word-break|overflow-wrap|vertical-align)$/,
	/^text-(?:align|decoration|overflow|shadow|transform)$/,
	/^(?:transform(?:-origin)?|translate|rotate|scale)$/,
	/^animation(?:-(?:name|duration|delay|timing-function|iteration-count|direction|fill-mode|play-state))?$/,
	/^transition(?:-(?:property|duration|delay|timing-function))?$/
];
const cssFunctions = new Set(
	'rgb rgba hsl hsla hwb oklch oklab lab lch color color-mix calc min max clamp var linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient translate translatex translatey translate3d rotate rotatex rotatey rotatez scale scalex scaley scale3d skew skewx skewy matrix matrix3d perspective cubic-bezier steps linear repeat minmax fit-content'.split(
		' '
	)
);

function escapeHtml(value: string) {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

function declarations(nodes: ChildNode[]) {
	return nodes
		.flatMap((node) => {
			if (node.type !== 'decl') return [];
			const { prop, value } = node;
			if (
				(!cssProperties.some((pattern) => pattern.test(prop)) &&
					!/^--[a-zA-Z0-9_-]+$/.test(prop)) ||
				value.length > 512 ||
				!/^[-a-zA-Z0-9_#%.,+*/()'" \t\r\n]+$/.test(value) ||
				value.includes('/*') ||
				[...value.matchAll(/([a-zA-Z0-9_-]+)\(/g)].some(
					([, name]) => !cssFunctions.has(name.toLowerCase())
				)
			)
				return [];
			return `${prop}:${value};`;
		})
		.join('');
}

function cssRules(nodes: ChildNode[], context: 'sheet' | 'media' | 'keyframes' = 'sheet'): string {
	return nodes
		.flatMap((node) => {
			if (node.type === 'rule') {
				const validSelector =
					context === 'keyframes'
						? /^(?:from|to|\d+(?:\.\d+)?%)(?:\s*,\s*(?:from|to|\d+(?:\.\d+)?%))*$/.test(
								node.selector
							)
						: /^[-a-zA-Z0-9_#.:*+~> ,()%\t\r\n]+$/.test(node.selector);
				if (validSelector && node.selector.length <= 256)
					return `${node.selector}{${declarations(node.nodes)}}`;
			}
			if (node.type !== 'atrule' || !node.nodes || context === 'keyframes') return [];
			if (node.name === 'keyframes' && /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(node.params))
				return `@keyframes ${node.params}{${cssRules(node.nodes, 'keyframes')}}`;
			if (
				context === 'sheet' &&
				node.name === 'media' &&
				/^\(\s*(?:prefers-reduced-motion\s*:\s*(?:reduce|no-preference)|(?:min-|max-)?width\s*:\s*\d+(?:px|em|rem))\s*\)$/.test(
					node.params
				)
			)
				return `@media ${node.params}{${cssRules(node.nodes, 'media')}}`;
			return [];
		})
		.join('');
}

function sanitizeCss(source: string, inline = false) {
	try {
		const { nodes } = postcss.parse(source);
		return inline ? declarations(nodes) : cssRules(nodes);
	} catch {
		return '';
	}
}

export function sanitizeBackgroundHtml(data: Buffer) {
	const source = new TextDecoder('utf-8', { fatal: true }).decode(data);
	if (!source.trim()) throw new Error('HTML background is empty');
	if (/<\?(?:php\b|=)/i.test(source)) throw new Error('Background must contain rendered HTML');
	const styles: string[] = [];
	let count = 0;
	function render(node: DefaultTreeAdapterTypes.ChildNode, depth = 0): string {
		if (++count > 1000 || depth > 32) throw new Error('HTML background is too complex');
		if ('value' in node) return escapeHtml(node.value);
		if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return '';
		const { tagName, childNodes } = node;
		if (tagName === 'style') {
			styles.push(
				sanitizeCss(childNodes.map((child) => ('value' in child ? child.value : '')).join(''))
			);
			return '';
		}
		if (tagName === 'html' || tagName === 'head')
			return childNodes.map((child) => render(child, depth + 1)).join('');
		if (tagName !== 'body' && !htmlTags.has(tagName)) return '';
		const attrs = node.attrs.flatMap(({ name, value, namespace }) => {
			if (namespace || value.length > 2048) return [];
			if (name === 'style') value = sanitizeCss(value, true);
			else if (name === 'colspan' || name === 'rowspan') {
				if (!/^\d{1,2}$/.test(value)) return [];
			} else if (
				['meter', 'progress'].includes(tagName) &&
				['value', 'min', 'max', 'low', 'high', 'optimum'].includes(name)
			) {
				if (!/^-?\d{1,12}(?:\.\d{1,8})?$/.test(value)) return [];
			} else if (!textAttributes.has(name)) return [];
			return ` ${name}="${escapeHtml(value)}"`;
		});
		const start = `<${tagName}${attrs.join('')}>`;
		return voidTags.has(tagName)
			? start
			: `${start}${childNodes.map((child) => render(child, depth + 1)).join('')}</${tagName}>`;
	}
	const content = parse(source, { scriptingEnabled: false })
		.childNodes.map((node) => render(node))
		.join('');
	const base =
		'html,body{margin:0;min-height:100%;overflow:hidden}body{color:#fff;font:14px system-ui,sans-serif}*,*::before,*::after{box-sizing:border-box}';
	const reducedMotion =
		'@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}';
	return `<!doctype html><html><head><meta charset="utf-8"><style>${base}</style><style>${styles.join('')}</style><style>${reducedMotion}</style></head>${content}</html>`;
}
