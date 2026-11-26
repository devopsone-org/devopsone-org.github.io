// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';
import { satteri } from '@astrojs/markdown-satteri';
import wikilinks from './src/plugins/wikilinks.mjs';
import glossary from './src/plugins/glossary.mjs';

const base = '';

// https://astro.build/config
export default defineConfig({
  site: 'https://devopsone-org.github.io',
  image: { layout: 'constrained' },
  markdown: {
    shikiConfig: { theme: 'github-dark-dimmed' },
    processor: satteri({ mdastPlugins: [wikilinks({ base }), glossary({ base })] })
  },
  vite: {
    plugins: [tailwindcss()]
  }
});
