import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import {donorSources} from './reference/sources'

export default defineConfig({
  root: import.meta.dirname,
  publicDir: resolve(import.meta.dirname, '../../public'),
  plugins: [donorSources(),vue()],
  resolve:{dedupe:['vue']},
  esbuild:{jsx:'automatic'},
  build: { outDir: resolve(import.meta.dirname, '../../../../test-results/design-v07'), emptyOutDir: true },
})
export type {Plugin as DesignPlugin} from 'vite'
