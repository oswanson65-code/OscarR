import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // steady-os lives inside a repo with another app; pin the workspace root here.
  outputFileTracingRoot: path.join(__dirname),
  turbopack: {
    root: path.join(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
