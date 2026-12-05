/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== 'production';

const nextConfig = {
  reactStrictMode: false,
  images: {
    unoptimized: true,
  },
  // `npm run build` writes a static site to out/, which server.py serves.
  ...(isDev ? {} : { output: 'export' }),
};

// In `npm run dev`, Next.js runs on :3000 and proxies /api to the Python server.
if (isDev) {
  nextConfig.rewrites = async () => {
    const backendPort = process.env.SOMRAIYLG_PORT || '8080';
    return [
      {
        source: '/api/:path*',
        destination: `http://127.0.0.1:${backendPort}/api/:path*`,
      },
    ];
  };
}

module.exports = nextConfig;
