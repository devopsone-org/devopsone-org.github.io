---
title: "Pipeline básico com Gitea Actions"
description: "Como rodar CI em um Gitea self-hosted usando uma sintaxe compatível com GitHub Actions."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [ci-cd/integracao-entrega-e-implantacao-continuas]
related: [ci-cd/pipeline-com-github-actions, ci-cd/pipeline-com-gitlab-ci]
fontes:
  - { titulo: "Gitea Docs: Gitea Actions", url: "https://docs.gitea.com/usage/actions/overview" }
  - { titulo: "Gitea Docs: Act Runner", url: "https://docs.gitea.com/usage/actions/act-runner" }
  - { titulo: "nektos/act: rodando GitHub Actions localmente", url: "https://github.com/nektos/act" }
---

![Diagrama de sequência animado entre Gitea, act_runner e Docker: o runner se registra com um token, o Gitea confirma, o runner pergunta por tarefas em polling, recebe o job lint, cria um container node:22 no Docker e devolve logs e status ao Gitea](./img/gitea-runner-sequencia.gif)

## Em 30 segundos

- O **Gitea Actions** lê workflows no formato do GitHub Actions, em `.gitea/workflows/`. Quem executa os jobs é o **act_runner**, que você instala e mantém.
- O runner é quem procura trabalho: ele se registra uma vez e depois pergunta ao Gitea, em polling, se há tarefa para as labels que atende. O Gitea não precisa alcançar o runner.
- A sintaxe é compatível, o ambiente não. A imagem do runner, o shell padrão e a origem das actions são diferenças que aparecem logo no primeiro pipeline.

## O workflow

```yaml
# .gitea/workflows/ci.yml
name: CI
on:
  push:
    branches: [main]

jobs:
  lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm run lint
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm test
  build:
    needs: [lint, test]
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm run build
```

É o mesmo YAML que rodaria no GitHub. Se o repositório tiver `.gitea/workflows/`, o Gitea usa essa pasta; se não tiver, lê `.github/workflows/`, o que facilita migrar.

## act_runner: labels e imagens

No `runs-on`, `ubuntu-latest` não é uma máquina Ubuntu: é uma **label** que o runner declara e associa a uma imagem Docker. No `config.yaml` do runner:

```yaml
runner:
  capacity: 2          # quantos jobs ao mesmo tempo
  labels:
    - "ubuntu-latest:docker://node:22-alpine"
container:
  network: "cilab"     # rede onde os containers dos jobs sobem
```

Cada job vira um container dessa imagem. Uma imagem pequena acelera o pipeline, mas pode não ter o que os workflows do GitHub esperam encontrar.

## Na prática: Gitea e runner em containers

Gitea 1.24 e act_runner 0.2.13, os dois em Docker, na mesma rede. O token de registro sai do próprio Gitea:

```console
$ docker exec -u git gitea gitea actions generate-runner-token
$ docker run -d --name runner --network cilab \
    -e GITEA_INSTANCE_URL=http://gitea:3000 \
    -e GITEA_RUNNER_REGISTRATION_TOKEN=<token> \
    -e CONFIG_FILE=/config.yaml -v $PWD/config.yaml:/config.yaml:ro \
    -v /var/run/docker.sock:/var/run/docker.sock \
    gitea/act_runner:0.2.13
$ docker logs runner
level=info msg="Registering runner, arch=amd64, os=linux, version=v0.2.13."
level=info msg="Runner registered successfully."
level=info msg="runner: runner-lab, with version: v0.2.13, with labels: [ubuntu-latest], declare successfully"
```

Primeiro push com o workflow acima. Os dois jobs falharam no primeiro step `run`:

```console
OCI runtime exec failed: exec failed: unable to start container process: exec: "bash": executable file not found in $PATH
  ❌  Failure - Main npm run lint
🏁  Job failed
```

O shell padrão dos steps `run` é `bash`, como no GitHub, e a imagem `node:22-alpine` só tem `sh`. Duas saídas: trocar a imagem da label por uma com bash (como `node:22-bookworm-slim`) ou declarar o shell no workflow:

```yaml
defaults:
  run:
    shell: sh
```

Segundo push, com `capacity: 2` no runner. Pela API do Gitea (saída resumida), os horários de cada job:

```console
$ curl -s -u devops:*** http://localhost:3300/api/v1/repos/devops/app-demo/actions/tasks
lint   success  início 18:45:10  fim 18:45:21
test   success  início 18:45:12  fim 18:45:21
build  success  início 18:45:23  fim 18:45:32
```

`lint` e `test` rodaram juntos; `build` só começou depois dos dois. Com `capacity: 1`, a primeira execução tinha rodado os jobs um de cada vez. No log do build:

```console
☁  git clone 'https://github.com/actions/checkout' # ref=v4
...
> app-demo@1.0.0 build
build gerado em dist/
🏁  Job succeeded
```

A primeira linha mostra outra diferença: o `actions/checkout` foi baixado do **github.com**. Por padrão, o Gitea resolve `uses:` no GitHub, então o runner precisa de saída para a internet, ou de um espelho das actions na própria instância (`[actions] DEFAULT_ACTIONS_URL = self` no `app.ini`).

## Compatibilidade, mas não identidade

| | GitHub Actions | Gitea Actions |
|---|---|---|
| Pasta | `.github/workflows/` | `.gitea/workflows/` (ou `.github/`) |
| Runners | hospedados pelo GitHub ou self-hosted | só self-hosted (act_runner) |
| `ubuntu-latest` | VM Ubuntu completa | a imagem que a label apontar |
| Actions | marketplace do GitHub | baixadas do GitHub ou de espelho local |
| Secrets | `${{ secrets.X }}` | `${{ secrets.X }}`, mesma sintaxe |

Actions que chamam a API do GitHub (criar release, comentar em PR) não funcionam sem adaptação, porque o endpoint é outro.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| job fica em "Waiting" para sempre | nenhum runner online com a label do `runs-on` | Administração do site → Runners; labels do runner |
| `exec: "bash": executable file not found` | imagem da label sem bash | `defaults.run.shell: sh` ou imagem com bash |
| checkout falha com erro de rede | runner sem acesso ao github.com | `DEFAULT_ACTIONS_URL` ou espelho das actions |
| job não alcança o Gitea (`connection refused`) | container do job fora da rede do Gitea | `container.network` no `config.yaml` |
| jobs paralelos rodando um por vez | `capacity: 1` no runner | aumente a capacity ou registre mais runners |

## Teste seu entendimento

<details>
<summary>O Gitea precisa conseguir abrir conexão com o act_runner?</summary>
<p>Não. O runner é quem inicia as conexões: registra-se e depois pergunta por tarefas em polling. Por isso ele funciona atrás de NAT ou firewall, desde que alcance o Gitea.</p>
</details>

<details>
<summary>O que <code>runs-on: ubuntu-latest</code> significa num act_runner?</summary>
<p>Só uma label. A imagem que roda o job é a que o runner associou a essa label no <code>config.yaml</code>, e pode ser um Alpine sem nada de Ubuntu.</p>
</details>

<details>
<summary>O mesmo workflow passou no GitHub e falhou no Gitea com "bash: not found". Por quê?</summary>
<p>Os steps <code>run</code> usam bash por padrão. As VMs do GitHub têm bash; a imagem do runner do Gitea pode não ter. Declare <code>shell: sh</code> ou use uma imagem com bash.</p>
</details>
