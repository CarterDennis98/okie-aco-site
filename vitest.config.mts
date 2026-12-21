import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    // Vitest doesn't read .env on its own; the DB-backed guards need DATABASE_URL.
    setupFiles: ["dotenv/config"],
    // One test file at a time. The DB-backed files share one database, and some read a whole
    // retailer -- counting it twice, or loading rows and their relations in two queries --
    // while others create and delete rows of their own. Run side by side they failed each
    // other at random, deploys #83 and #117 among them. One at a time the suite takes about
    // forty seconds rather than four.
    fileParallelism: false,
    // next-auth imports `next/server` without an extension, which Node's ESM resolver
    // refuses (next has no exports map). Inlined, Vite resolves it instead.
    server: { deps: { inline: ["next-auth"] } },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws unless resolved through Next's react-server condition.
      // Modules under test import it correctly; this lets Node run them anyway.
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
});
