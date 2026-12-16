import { resolve } from "node:path";
import type { NextConfig } from "next";
export default {
  output: "standalone",
  outputFileTracingRoot: resolve(__dirname, "../.."),
  experimental: { serverActions: { bodySizeLimit: "2300kb" } },
  poweredByHeader: false,
  logging: { incomingRequests: false, serverFunctions: false },
} satisfies NextConfig;
