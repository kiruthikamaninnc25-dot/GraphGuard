/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // neo4j-driver is a native-ish CommonJS package; keep it external to the
  // server bundle so Next does not try to trace/bundle its optional deps.
  serverExternalPackages: ['neo4j-driver'],
};

export default nextConfig;
