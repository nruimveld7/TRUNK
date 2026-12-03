import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const basePath = process.env.KIT_BASE_PATH ?? '/TRUNK';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter(),
		paths: {
			base: basePath === '/' ? '' : basePath.replace(/\/+$/, '')
		}
	}
};

export default config;
