import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3001',
    },
    watch: {
      ignored: ['**/Examly-React-Project.zip', '**/server/data/**'],
    },
  },
});
