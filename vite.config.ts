import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  optimizeDeps: { include: ['@huggingface/transformers'] }, // only a worker imports it; found late, it would reload the page
});
