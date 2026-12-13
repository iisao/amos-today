// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import vercel from '@astrojs/vercel';

/** @param {string} page */
function isPrivatePath(page) {
  try {
    const path = new URL(page).pathname;
    if (path === '/phd' || path.startsWith('/phd/')) return true;
    if (path === '/money' || path.startsWith('/money/')) return true;
    if (path === '/api/money' || path.startsWith('/api/money/')) return true;
    return false;
  } catch {
    return page.includes('/phd') || page.includes('/money');
  }
}

// https://astro.build/config
export default defineConfig({
  site: 'https://amos.today',
  output: 'static',
  adapter: vercel(),
  integrations: [sitemap({ filter: (page) => !isPrivatePath(page) })],
  vite: {
    plugins: [tailwindcss()]
  }
});
