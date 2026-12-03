import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { sveltekit } from '@sveltejs/kit/vite';

const publicHost = process.env.VITE_PUBLIC_HOST ?? '172.28.64.11';
const publicPort = Number(process.env.VITE_PUBLIC_PORT ?? 444);
const basePath = (process.env.KIT_BASE_PATH ?? '/TRUNK').replace(/\/+$/, '') || '/';

export default defineConfig({
	plugins: [sveltekit()],
	server: {
		origin: `https://${publicHost}:${publicPort}`,
		hmr: {
			protocol: 'wss',
			host: publicHost,
			clientPort: publicPort,
			path: '/__vite_ws'
		}
	},

	test: {
		expect: { requireAssertions: true },

		projects: [
			{
				extends: './vite.config.ts',

				test: {
					name: 'client',

					browser: {
						enabled: true,
						provider: playwright(),
						instances: [{ browser: 'chromium', headless: true }]
					},

					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					exclude: ['src/lib/server/**']
				}
			},

			{
				extends: './vite.config.ts',

				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
