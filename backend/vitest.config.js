import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        setupFiles: ["./tests/setup/vitest.setup.js"],
        testTimeout: 10000,
        hookTimeout: 30000,

        coverage: {
            provider: "v8",
            include: ["src/**/*.js"],
            exclude: ["**/*.test.js", "tests/**"],
            reporter: ["text", "html"],
        },
    },
});