---
title: "Pipeline básico com GitLab CI"
description: "Estrutura mínima de um .gitlab-ci.yml para lint, teste e build, com stages e cache."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [ci-cd/integracao-entrega-e-implantacao-continuas]
related: [ci-cd/pipeline-com-github-actions, ci-cd/pipeline-com-gitea-actions]
fontes:
  - { titulo: "GitLab Docs: Get started with GitLab CI/CD", url: "https://docs.gitlab.com/ci/" }
  - { titulo: "GitLab Docs: Caching in GitLab CI/CD", url: "https://docs.gitlab.com/ci/caching/" }
  - { titulo: "GitLab Docs: CI/CD YAML syntax reference", url: "https://docs.gitlab.com/ci/yaml/" }
---

![Diagrama animado de um pipeline GitLab: os jobs lint e test ficam no stage test e rodam em paralelo; os dois levam ao job build, no stage build, que passa o artifact dist/ para o job deploy, que só roda na main](./img/gitlab-stages.gif)

## Em 30 segundos

- O pipeline mora em `.gitlab-ci.yml`, na raiz do repositório. **Stages** rodam em sequência; **jobs** do mesmo stage rodam em paralelo.
- **Artifacts** passam arquivos de um job para os seguintes no mesmo pipeline. **Cache** só acelera execuções futuras e pode não existir.
- `needs` troca a fila de stages por um grafo de dependências. É mais rápido, mas um job com `needs` não espera os outros jobs do stage anterior, nem os que falharam.

## Pipeline mínimo

```yaml
# .gitlab-ci.yml
stages:
  - test
  - build
  - deploy

default:
  image: node:22-alpine
  cache:
    key:
      files: [package-lock.json]
    paths:
      - .npm/
  before_script:
    - npm ci --cache .npm --prefer-offline

lint:
  stage: test
  script:
    - npm run lint

test:
  stage: test
  script:
    - npm test

build:
  stage: build
  script:
    - npm run build
  artifacts:
    paths:
      - dist/
    expire_in: 1 week

deploy:
  stage: deploy
  script:
    - ./deploy.sh dist/
  rules:
    - if: $CI_COMMIT_BRANCH == "main"
```

| Peça | O que faz |
|---|---|
| `stages` | a ordem dos estágios; cada job pertence a um |
| `default` | imagem, cache e `before_script` herdados por todos os jobs |
| `script` | os comandos do job; o primeiro que falhar derruba o job |
| `artifacts` | arquivos guardados pelo GitLab e entregues aos jobs seguintes |
| `cache` | diretório salvo entre pipelines para acelerar (aqui, o cache do npm) |
| `rules` | quando o job entra no pipeline; substitui `only`/`except` |

A chave de cache baseada em `package-lock.json` faz o cache ser reaproveitado até as dependências mudarem. Cachear `node_modules/` direto também funciona, mas o `npm ci` apaga a pasta antes de instalar, então o ganho é menor.

## Na prática: GitLab e runner locais

GitLab CE 17.11 e gitlab-runner 17.11 com executor Docker, os dois em containers. Antes de dar push, o endpoint de CI Lint valida o arquivo. Com um stage digitado errado (resposta resumida):

```console
$ curl -s -H "PRIVATE-TOKEN: $TOKEN" -H 'Content-Type: application/json' \
    -X POST "$GITLAB/api/v4/projects/1/ci/lint" --data @ci.json
valid: false
errors: ['test job: chosen stage tests does not exist; available stages are .pre, test, build, .post']
```

Corrigido o stage, o próximo erro aparece:

```console
errors: ['build job: undefined need: testes']
```

O mesmo validador está na interface, em **Build → Pipeline editor**. Com o arquivo válido, o push dispara o pipeline. Pela API, os horários de cada job (saída resumida):

```console
stage   job     status   início    fim
test    lint    success  18:51:38  18:51:53
test    test    success  18:51:38  18:51:53
build   build   success  18:51:57  18:52:04
deploy  deploy  success  18:52:05  18:52:13
```

`lint` e `test` começaram no mesmo segundo; `build` esperou os dois. No log do `deploy`, o artifact do build chegando:

```console
Downloading artifacts for build (3)...
Downloading artifacts from coordinator... ok        host=gitlab id=3 responseStatus=200 OK
$ ls dist/
index.html
```

### needs: mais rápido, e um cuidado

Agora o `build` com `needs: [lint]`, o `deploy` com `needs: [build]` e um teste que demora 20 segundos e falha:

```console
stage   job     status   início    fim
test    lint    success  18:52:32  18:52:40
test    test    failed   18:52:33  18:52:59
build   build   success  18:52:44  18:52:50
deploy  deploy  success  18:52:54  18:53:00
```

O pipeline terminou como `failed`, mas o **deploy rodou** às 18:52:54, cinco segundos antes de o teste falhar. Com `needs`, cada job olha só para as dependências que declarou. Sem `needs`, o stage `build` nem começaria. Se o deploy depende dos testes, eles precisam estar na lista: `needs: [build, test]`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `chosen stage X does not exist` | stage do job não está na lista `stages` | CI Lint ou Pipeline editor |
| job preso em `pending` | nenhum runner com as `tags` pedidas, ou runner offline | Settings → CI/CD → Runners |
| job seguinte não acha o `dist/` | faltou `artifacts`, ou ele expirou | aba Artifacts do job anterior |
| `npm ci` lento em toda execução | cache com chave errada ou em runner diferente | log do job, na etapa `Checking cache` |
| deploy rodou com teste falhando | `needs` sem o job de teste | grafo do pipeline (aba Needs) |

## Teste seu entendimento

<details>
<summary>Qual a diferença entre <code>cache</code> e <code>artifacts</code>?</summary>
<p>Artifacts são resultados do pipeline: o GitLab guarda e entrega aos jobs seguintes, com garantia. Cache é otimização entre pipelines: pode não existir, e o job precisa funcionar sem ele.</p>
</details>

<details>
<summary>Dois jobs do mesmo stage: um falha. O que acontece com o outro e com o próximo stage?</summary>
<p>O outro continua até o fim, porque roda em paralelo. O próximo stage não começa, e seus jobs ficam como skipped, a menos que usem <code>needs</code> apontando só para jobs que passaram, ou <code>when: always</code>.</p>
</details>

<details>
<summary>Por que o deploy do laboratório rodou mesmo com o teste falhando?</summary>
<p>Porque tinha <code>needs: [build]</code>, e o build tinha <code>needs: [lint]</code>. Com <code>needs</code>, o job só espera o que está na lista. O teste não estava em nenhuma das duas.</p>
</details>
