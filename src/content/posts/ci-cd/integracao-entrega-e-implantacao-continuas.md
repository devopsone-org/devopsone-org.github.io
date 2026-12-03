---
title: "CI/CD: Integração, Entrega e Implantação Contínuas"
description: "A diferença entre CI, Continuous Delivery e Continuous Deployment e até onde cada um automatiza o pipeline."
date: 2026-09-27
updatedDate: 2026-12-02
related: [cloud/devops-cultura-calms-e-metricas-dora, cloud/cicd-estrategias-blue-green-canary-rolling, ci-cd/gitflow-trunk-based-e-versionamento-semantico, ci-cd/sonarqube-qualidade-de-codigo-no-pipeline]
fontes:
  - { titulo: "Martin Fowler: Continuous Integration", url: "https://martinfowler.com/articles/continuousIntegration.html" }
  - { titulo: "Red Hat: O que é CI/CD?", url: "https://www.redhat.com/pt-br/topics/devops/what-is-ci-cd" }
  - { titulo: "Atlassian: Continuous integration vs. delivery vs. deployment", url: "https://www.atlassian.com/continuous-delivery/principles/continuous-integration-vs-delivery-vs-deployment" }
---

![Animação passo a passo de um pipeline: o commit dispara lint e testes, um teste falha e o feedback volta ao dev em minutos; corrigido, o build gera a imagem app:1.4.2 uma única vez, passa pelos gates de segurança, sobe em staging e chega à produção, com aprovação manual no Delivery e automática no Deployment](./img/pipeline-cicd.gif)

## Em 30 segundos

- **CI**: integrar na branch principal com frequência, com build e testes automáticos a cada mudança.
- **Continuous Delivery**: todo commit que passa no pipeline está pronto para produção, mas alguém decide quando publicar. **Continuous Deployment**: publica sozinho.
- Dois princípios sustentam o pipeline: **falhar cedo** (etapas baratas primeiro) e **build once, deploy many** (o mesmo artefato em todos os ambientes).

## CI (Continuous Integration)

Desenvolvedores integram mudanças com frequência num repositório compartilhado, e cada mudança dispara validações automatizadas.

```
Commit → Build → Test → Analyze → Package → Staging → Production
```

Etapas comuns: checkout, build, testes unitários, lint, análise estática e geração do artefato. O objetivo é detectar conflitos cedo e evitar a "semana de integração", em que branches que viveram meses separadas finalmente se encontram.

Uma consequência que pouca gente lembra: CI é uma prática, não uma ferramenta. Rodar Jenkins num repositório em que cada branch vive três semanas é ter um servidor de build, e não integração contínua.

## Continuous Delivery x Continuous Deployment

- **Continuous Delivery**: o software passa por um pipeline automatizado e fica em estado implantável. Colocar em produção pode depender de decisão manual, janela de negócio ou aprovação.
- **Continuous Deployment**: toda mudança aprovada por todos os gates é implantada automaticamente em produção.

A diferença está só no último passo do GIF. E Continuous Deployment só é seguro com testes confiáveis, [[cicd-estrategias-blue-green-canary-rolling|estratégias de deploy]] que limitem o estrago e monitoramento que dispare o rollback.

## Quality Gates

Critérios que uma mudança precisa atender para avançar: testes aprovados, cobertura mínima, nenhuma vulnerabilidade crítica, revisão de código aprovada. Um pipeline sem gates que realmente bloqueiam é só automação de deploy, não controle de qualidade. O post sobre [[sonarqube-qualidade-de-codigo-no-pipeline|SonarQube]] mostra um gate na prática.

## Testes no pipeline

| Tipo | O que valida | Custo e velocidade |
|---|---|---|
| Lint e formatação | estilo e erros óbvios | segundos |
| Unitários | unidades isoladas de código | segundos a poucos minutos |
| SAST | vulnerabilidades no código-fonte, sem executar | minutos |
| SCA | vulnerabilidades conhecidas nas dependências | minutos |
| Secrets scanning | tokens e chaves vazados no código | segundos |
| Integração | componentes conversando (banco, fila) | minutos |
| Contrato | interfaces entre serviços continuam compatíveis | minutos |
| End-to-end | o fluxo completo da aplicação | dezenas de minutos |
| DAST | a aplicação **rodando**, sob ataque simulado | dezenas de minutos |

A tabela já está na ordem que um pipeline costuma seguir. É a pirâmide de testes aplicada ao tempo: muitos testes baratos no começo, poucos testes caros no fim.

## Pipeline as Code e artefatos

- **Pipeline as Code**: o pipeline fica num arquivo versionado, com revisão, histórico e reprodutibilidade.
- **Artifact**: o resultado do build (pacote, binário, imagem).
- **Artifact Repository**: guarda artefatos versionados (Harbor, Nexus, Artifactory, GHCR) para rastreabilidade e rollback.
- **Build once, deploy many**: o mesmo artefato validado percorre todos os ambientes. Rebuildar em cada ambiente reintroduz o risco de divergência: uma dependência pode mudar entre um build e outro.
- **Immutable artifact**: um artefato publicado nunca é alterado. Mudou, é versão nova. Por isso a tag `latest` não serve para deploy.

## Na prática: um pipeline que falha cedo

Um workflow do GitHub Actions com as etapas em ordem de custo. O build da imagem só roda se lint e testes passarem, e a imagem é identificada pelo SHA do commit, para que staging e produção usem exatamente o mesmo artefato:

```yaml
# .github/workflows/ci.yml
name: ci
on:
  push:
    branches: [main]
  pull_request:

jobs:
  testes:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm test -- --coverage

  build:
    needs: testes
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@v4
      - uses: docker/login-action@v3
        with:
          registry: ghcr.io
          username: ${{ github.actor }}
          password: ${{ secrets.GITHUB_TOKEN }}
      - uses: docker/build-push-action@v6
        with:
          push: true
          tags: ghcr.io/${{ github.repository }}:${{ github.sha }}

  deploy-producao:
    needs: build
    runs-on: ubuntu-latest
    environment: producao
    steps:
      - run: echo "deploy de ghcr.io/${{ github.repository }}:${{ github.sha }}"
```

O `environment: producao` é o que separa Delivery de Deployment nesse workflow. Com uma regra de proteção que exige aprovação no environment, é Continuous Delivery: o job espera alguém aprovar. Sem a regra, é Continuous Deployment. Os detalhes de cada passo estão no post de [[pipeline-com-github-actions|pipeline com GitHub Actions]].

## Rollback, roll forward e migração de banco

- **Rollback**: voltar à versão anterior, de forma rápida e segura. Com artefatos imutáveis, é só reimplantar a imagem anterior.
- **Roll forward**: corrigir e publicar uma versão nova, em vez de voltar. Faz sentido quando o pipeline é rápido o bastante.
- **Migração de banco**: durante o deploy, duas versões da aplicação rodam juntas. Mudanças de schema precisam ser compatíveis com as duas (o padrão *expand and contract*), ou o rollback deixa de ser possível.

## Quando dá errado

| Sinal | Problema | O que fazer |
|---|---|---|
| pipeline leva 40 minutos para dar o primeiro erro | etapas caras antes das baratas | lint e unitários primeiro; paralelize |
| "na minha máquina passa" | ambiente de CI diferente do local | containers para build e testes; versões fixas |
| testes que falham às vezes (flaky) | dependência de ordem, tempo ou rede | coloque em quarentena e corrija; nunca ignore |
| staging funcionou e produção não | artefato reconstruído para produção | promova a mesma imagem entre ambientes |
| deploy de sexta virou incidente | deploy grande e raro | deploys menores e mais frequentes |
| ninguém sabe qual versão está em produção | tags mutáveis como `latest` | versione pelo SHA ou por SemVer |

## Teste seu entendimento

<details>
<summary>Um time faz build e testes automáticos, mas publica em produção uma vez por mês, depois de aprovação. É Continuous Delivery?</summary>
<p>Só se todo commit aprovado no pipeline estiver de fato pronto para ir à produção a qualquer momento. Se a publicação mensal exige uma rodada de testes manuais e correções, é CI com releases manuais, não Continuous Delivery.</p>
</details>

<details>
<summary>Por que não rebuildar a imagem para cada ambiente?</summary>
<p>Porque o build pode produzir algo diferente: uma dependência pode ter mudado de versão, uma imagem base pode ter sido atualizada. O que foi testado em staging precisa ser exatamente o que vai para produção.</p>
</details>

<details>
<summary>Onde colocar o SAST no pipeline: antes ou depois dos testes end-to-end?</summary>
<p>Antes. O SAST é rápido e não precisa da aplicação rodando. Etapas baratas vêm primeiro para que um problema simples seja apontado em minutos.</p>
</details>
