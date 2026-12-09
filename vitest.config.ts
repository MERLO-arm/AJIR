import path from "node:path";
import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, "migrations");
  const migrations = await readD1Migrations(migrationsPath);

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ENVIRONMENT: "development",
            CINETPAY_SANDBOX_SIMULATOR: "true",
            REQUIRE_ADMIN_2FA: "false",
            SESSION_SECRET: "vitest-ajir-session-secret-0123456789abcdef",
            QR_SIGNING_SECRET: "vitest-ajir-qr-signing-secret-fedcba9876543210",
            DOWNLOAD_SIGNING_SECRET: "vitest-ajir-download-secret-a1b2c3d4e5f60718",
          },
        },
      }),
    ],
    test: {
      testTimeout: 30_000,
      setupFiles: ["./tests/setup.ts"],
      deps: {
        optimizer: {
          ssr: {
            enabled: true,
            include: ["qrcode", "@pdf-lib/fontkit", "pdf-lib", "pako", "fflate"],
          },
        },
      },
    },
  };
});
