import type { NextConfig } from "next";

const notInBrowser = { browser: "./src/modules/social/lib/video-editor/not-in-browser.ts" };

const nextConfig: NextConfig = {
  // Produces `.next/standalone` so we can ship a prebuilt server without
  // running `next build` on production hosts that cannot build.
  output: "standalone",
  // Started as a process of its own (server/research/pdf-text.process.ts), so no import leads to it.
  outputFileTracingIncludes: {
    "/api/social/research/data/file": [
      "./src/modules/social/server/research/pdf-text.child.mjs",
      "./node_modules/unpdf/**/*",
    ],
  },
  // Cap static-generation workers so 2GB prod hosts / laptops do not OOM (exit 137).
  experimental: {
    cpus: 1,
  },
  turbopack: {
    resolveAlias: {
      // Subtitles take only the speech files of this library, see lib/video-editor/whisper.ts.
      "transformers-src/*": "./node_modules/@huggingface/transformers/src/*",
      "node:fs": notInBrowser,
      "node:path": notInBrowser,
      "node:url": notInBrowser,
      "node:module": notInBrowser,
      "node:stream": notInBrowser,
      "node:stream/promises": notInBrowser,
      sharp: notInBrowser,
    },
  },
};

export default nextConfig;
