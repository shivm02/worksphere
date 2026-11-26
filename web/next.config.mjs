/** API calls go to the Express service through a same-origin rewrite, so the browser never needs CORS. */
export default { output: 'standalone', async rewrites() { return [{ source: '/api/:path*', destination: `${process.env.API_URL ?? 'http://localhost:4000'}/api/:path*` }]; } };
