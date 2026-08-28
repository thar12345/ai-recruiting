import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@provena/config", "@provena/database"],
  typedRoutes: true,
};

export default nextConfig;
