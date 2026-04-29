import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["libsodium-wrappers"],
};

export default nextConfig;
