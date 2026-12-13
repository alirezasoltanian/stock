import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.STOCK_DEV_DIST_DIR ?? ".next",
  typescript: { tsconfigPath: process.env.STOCK_DEV_TSCONFIG ?? "tsconfig.json" },
  output: "standalone",
  experimental: {
    // Broker screenshots and Excel exports are uploaded through server actions.
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
