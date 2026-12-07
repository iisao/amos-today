// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';

// https://astro.build/config
export default defineConfig({
  site: 'https://amos.today',
  integrations: [sitemap({ filter: (page) => !page.includes('/phd') })],
  vite: {
    plugins: [tailwindcss()]
  }
});
