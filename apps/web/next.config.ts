import type { NextConfig } from "next";
export default {
  output: "standalone",
  poweredByHeader: false,
  logging: { incomingRequests: false, serverFunctions: false },
} satisfies NextConfig;
