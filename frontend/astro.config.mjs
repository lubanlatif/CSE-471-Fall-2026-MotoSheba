import { defineConfig } from 'astro/config';

const fastApiUrl = process.env.FASTAPI_URL || 'http://127.0.0.1:8000';

export default defineConfig({
  site: 'https://www.motosheba.com',
  output: 'static',
  trailingSlash: 'never',
  vite: {
    server: {
      proxy: {
        '/api': {
          target: fastApiUrl,
          changeOrigin: true,
        },
      },
    },
  },
});
