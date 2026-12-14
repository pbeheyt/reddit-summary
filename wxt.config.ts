import { defineConfig } from 'wxt';
import {
  ALLOWED_IMAGE_HOSTS,
  ALLOWED_REDDIT_HOSTS,
} from './src/lib/constants';

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-svelte'],
  vite: () => ({
    esbuild: {
      charset: 'ascii',
    },
  }),
  manifest: ({ browser, manifestVersion }) => ({
    name: 'Reddit Summary',
    description:
      'Summarize Reddit posts, external links, images, and comments right inside Reddit using your own AI API key.',
    permissions: ['storage'],
    host_permissions: [
      ...Array.from(ALLOWED_REDDIT_HOSTS, (host) => `https://${host}/*`),
      ...Array.from(ALLOWED_IMAGE_HOSTS, (host) => `https://${host}/*`),
      'https://r.jina.ai/*',
      'https://generativelanguage.googleapis.com/*',
    ],
    ...(manifestVersion === 3
      ? { optional_host_permissions: ['https://*/*', 'http://*/*'] }
      : { optional_permissions: ['https://*/*', 'http://*/*'] }),
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'reddit-summary@pbeheyt.local',
          strict_min_version: '140.0',
          data_collection_permissions: {
            required: ['none'],
          },
        },
      },
    }),
  }),
});
