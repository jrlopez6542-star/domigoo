/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    unoptimized: true,
  },
  outputFileTracingIncludes: {
    "/legal/**": ["../../docs/legal/**"],
    "/privacidad": ["../../docs/legal/*.md"],
  },
};

export default nextConfig;
