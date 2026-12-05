import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.ts"],
    // 源码为 TS，vitest 原生转译，无需额外插件
  },
});
