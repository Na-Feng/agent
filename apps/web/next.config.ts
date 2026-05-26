import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@agent/contracts"],
};

export default nextConfig;
