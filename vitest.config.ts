import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vitest/config";

// Separate from vite.config.ts so the PWA plugin doesn't run during tests.
export default defineConfig({
	plugins: [sveltekit()],
	test: {
		include: ["src/**/*.test.ts"],
		environment: "node",
		restoreMocks: true,
	},
});
