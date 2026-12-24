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
  // endereços antigos de posts que mudaram de categoria
  redirects: {
    '/categorias/cloud/devops-cultura-calms-e-metricas-dora/': '/categorias/devops/devops-cultura-calms-e-metricas-dora/',
    '/categorias/cloud/sre-confiabilidade-e-toil/': '/categorias/sre/sre-confiabilidade-e-toil/',
    '/categorias/cloud/incidentes-self-healing-e-postmortem-blameless/': '/categorias/sre/incidentes-self-healing-e-postmortem-blameless/',
    '/categorias/cloud/sli-slo-sla-error-budget/': '/categorias/sre/sli-slo-sla-error-budget/',
    '/categorias/cloud/observabilidade-metricas-logs-traces/': '/categorias/sre/observabilidade-metricas-logs-traces/',
    '/categorias/cloud/resiliencia-timeout-retry-circuit-breaker/': '/categorias/sre/resiliencia-timeout-retry-circuit-breaker/',
    '/categorias/cloud/teste-do-caos-e-testes-de-resiliencia/': '/categorias/sre/teste-do-caos-e-testes-de-resiliencia/',
  },
  image: { layout: 'constrained' },
  markdown: {
    shikiConfig: { theme: 'github-dark-dimmed' },
    processor: satteri({ mdastPlugins: [wikilinks({ base }), glossary({ base })] })
  },
  vite: {
    plugins: [tailwindcss()]
  }
});
