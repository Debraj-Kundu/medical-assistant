import type { NextConfig } from 'next';

// The Docker image runs the self-contained standalone server (web/Dockerfile sets DOCKER_BUILD).
// Hosts that run `npm start` themselves, like Render's Node runtime, use the regular build.
const config: NextConfig = process.env.DOCKER_BUILD ? { output: 'standalone' } : {};
export default config;
