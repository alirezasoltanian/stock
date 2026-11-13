import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    // Broker screenshots and Excel exports are uploaded through server actions.
    serverActions: { bodySizeLimit: "10mb" },
  },
};

export default nextConfig;
