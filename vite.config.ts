import { betaNotesPlugin } from "./scripts/betaNotes";
import { settingsAiPlugin } from "./scripts/settingsAiPlugin";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import tailwindcss from "@tailwindcss/vite";

function htmlEnvVarReplacePlugin(env: Record<string, string>): Plugin {
  return {
    name: "html-transform",
    transformIndexHtml: {
      order: "pre",
      handler: (html: string): string =>
        html.replace(/%(.*?)%/g, (match, p1) => env[p1] ?? match),
    },
  };
}

/**
 * `@keyboard-hub/adapter-zmk` is built against its own copy of the ZMK Studio
 * client, but `call_rpc` serializes through a module-level mutex. Two copies
 * means one `RpcConnection` guarded by two independent mutexes, and concurrent
 * calls corrupt the shared request/response streams. The two clients are the
 * same upstream with identical wire types, so collapse them onto the fork DYA
 * Studio already uses.
 *
 * Mirrored in `tsconfig.app.json` (`paths`) and `jest.config.ts`
 * (`moduleNameMapper`) — all three must agree.
 */
const ZMK_STUDIO_CLIENT_ALIASES = [
  {
    find: /^@keyboard-hub\/zmk-studio-ts-client$/,
    replacement: fileURLToPath(
      new URL("./src/lib/abyss/zmkStudioClientCompat.ts", import.meta.url),
    ),
  },
  {
    find: "@keyboard-hub/zmk-studio-ts-client",
    replacement: "@zmkfirmware/zmk-studio-ts-client",
  },
];

// https://vite.dev/config/
export default defineConfig(async ({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  return {
    // `./` lets the Electron `file://` build resolve assets; web release sets `VITE_BASE=/`.
    base: env.VITE_BASE || "./",
    resolve: { alias: ZMK_STUDIO_CLIENT_ALIASES },
    plugins: [
      settingsAiPlugin(mode),
      env.VITE_BUILD_LABEL === "Dev" &&
        env.VITE_BASE === "/" &&
        betaNotesPlugin(),
      command === "build" &&
        env.VITE_BASE === "/" &&
        (await import("./scripts/releaseCards")).releaseCards(
          env.VITE_BUILD_LABEL,
        ),
      tailwindcss(),
      react({
        babel: {
          plugins: [["babel-plugin-react-compiler"]],
        },
      }),
      svgr(),
      htmlEnvVarReplacePlugin({
        VITE_GOOGLE_ANALYTICS_ID:
          env.VITE_GOOGLE_ANALYTICS_ID || "G-32NGG9Y4BQ",
      }),
    ],
  };
});
