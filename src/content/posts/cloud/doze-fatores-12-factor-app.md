---
title: "12-Factor App: princípios para aplicações cloud-native"
description: "Metodologia para construir aplicações portáveis, automatizáveis e que escalam bem em ambientes de nuvem."
date: 2026-09-27
updatedDate: 2026-12-02
related: [kubernetes/configmaps-e-secrets, docker/dockerfile-multi-stage-build, kubernetes/deployments-e-replicasets]
fontes:
  - { titulo: "The Twelve-Factor App (em português)", url: "https://12factor.net/pt_br/" }
  - { titulo: "Red Hat: O que são aplicações nativas em nuvem?", url: "https://www.redhat.com/pt-br/topics/cloud-native-apps" }
---

![Grade animada com os doze fatores: codebase, dependências, config, serviços de apoio, build-release-run, processos, port binding, concorrência, descartabilidade, paridade dev/prod, logs e processos admin; config e logs ganham destaque como os mais violados](./img/doze-fatores.gif)

## Em 30 segundos

- O **12-Factor App** reúne doze regras para que uma aplicação rode igual em qualquer ambiente, escale adicionando processos e possa ser destruída e recriada a qualquer momento.
- Os fatores mais violados na prática são **config** (credencial e URL dentro do código ou da imagem) e **logs** (arquivo de log dentro do container).
- Kubernetes e containers assumem esses princípios. Uma aplicação que os ignora até roda, mas briga com a plataforma: não escala, perde dados ao reiniciar e demora para desligar.

## Por que esses princípios existem

A metodologia foi escrita em 2011 por engenheiros do Heroku, a partir do que viam em milhares de aplicações rodando na plataforma. O foco é portabilidade, automação e separação clara entre o que muda por ambiente (configuração) e o que não muda (código). Uma década depois, os mesmos princípios descrevem bem o que o Kubernetes espera de um workload.

## Os doze fatores

| # | Fator | A regra | Sinal de que está sendo violado |
|---|---|---|---|
| 1 | **Codebase** | um repositório, vários deploys (dev, staging, prod) | um branch ou um repositório por cliente |
| 2 | **Dependências** | declaradas e isoladas, nunca assumidas do sistema | "precisa instalar o ImageMagick no servidor antes" |
| 3 | **Config** | tudo que muda por ambiente vem de variáveis de ambiente | `if ambiente == "prod"` no código; senha no repositório |
| 4 | **Serviços de apoio** | banco, fila, cache e e-mail são recursos anexados, trocados por config | trocar de banco exige mudar código |
| 5 | **Build, release, run** | compilar, juntar com a config e executar são etapas separadas | editar arquivo direto no servidor de produção |
| 6 | **Processos** | sem estado; o que precisa durar fica num serviço de apoio | sessão de usuário na memória do processo |
| 7 | **Port binding** | a aplicação expõe o próprio serviço numa porta | depende de um servidor de aplicação instalado na máquina |
| 8 | **Concorrência** | escala adicionando processos, não aumentando um só | só escala trocando por uma máquina maior |
| 9 | **Descartabilidade** | sobe rápido e desliga limpo ao receber SIGTERM | `docker stop` sempre leva 10 s |
| 10 | **Paridade dev/prod** | ambientes o mais parecidos possível | SQLite em dev, PostgreSQL em produção |
| 11 | **Logs** | fluxo de eventos no stdout; quem coleta é a plataforma | `app.log` crescendo dentro do container |
| 12 | **Processos admin** | tarefas pontuais rodam com o mesmo código e config | script de migração que só funciona no notebook de alguém |

## Na prática: config, logs e SIGTERM

Uma aplicação mínima que segue três fatores: lê a configuração do ambiente (3), escreve no stdout (11) e trata o SIGTERM para desligar limpo (9).

```python
# app.py
import os, signal, sys, time

porta = os.environ.get("PORT", "8080")
ambiente = os.environ.get("APP_ENV", "dev")
print(f"subindo na porta {porta} em {ambiente}", flush=True)

def encerrar(sinal, frame):
    print("SIGTERM recebido: terminando o que estava em andamento", flush=True)
    sys.exit(0)

if os.environ.get("TRATAR_SIGTERM", "1") == "1":
    signal.signal(signal.SIGTERM, encerrar)

while True:
    time.sleep(1)
```

```dockerfile
FROM python:3.13-alpine
COPY app.py /app.py
CMD ["python", "/app.py"]
```

A mesma imagem, configurada de fora, sem rebuild:

```console
$ docker build -t fator:exec .
$ docker run -d --name f12 -e APP_ENV=producao -e PORT=3000 fator:exec
$ time docker stop f12
real    0m0.26s

$ docker logs f12
subindo na porta 3000 em producao
SIGTERM recebido: terminando o que estava em andamento
```

Os logs vieram do stdout, sem nenhum arquivo dentro do container. No Kubernetes, é o mesmo stdout que o `kubectl logs` mostra e que o coletor de logs do cluster envia para o Loki ou o Elasticsearch.

Agora desligando o tratamento do sinal:

```console
$ docker run -d --name f12 -e TRATAR_SIGTERM=0 fator:exec
$ time docker stop f12
real    0m10.21s
```

Dez segundos. O processo é o PID 1 do container, e o kernel não aplica a ação padrão de um sinal ao PID 1: sem um handler registrado, o SIGTERM é ignorado. O Docker espera o prazo e manda SIGKILL. No Kubernetes, o prazo é o `terminationGracePeriodSeconds` (30 s por padrão), e cada rollout ou scale down fica esse tempo esperando, além de cortar as requisições em andamento sem aviso.

Para limpar: `docker rm f12; docker rmi fator:exec`.

## Relação com containers e Kubernetes

| Fator | No Kubernetes |
|---|---|
| Config | ConfigMap e Secret, injetados como variável ou arquivo |
| Serviços de apoio | Service ou endpoint externo, com o endereço na config |
| Build, release, run | imagem imutável + manifest com a config + o Pod rodando |
| Processos | Deployment sem estado; o que tem estado vai para StatefulSet ou serviço gerenciado |
| Concorrência | `replicas` e o HPA |
| Descartabilidade | SIGTERM, `terminationGracePeriodSeconds` e readiness probe |
| Logs | stdout coletado pela plataforma |
| Processos admin | Job ou CronJob com a mesma imagem |

> Twelve-Factor não exige containers. E stateless não quer dizer "aplicação sem banco": quer dizer que o **processo** não guarda estado durável localmente. Os dados ficam em serviços externos, e o processo pode ser recriado a qualquer momento sem perder nada.

## Quando dá errado

| Sintoma | Fator violado | Como confirmar |
|---|---|---|
| usuário deslogado a cada deploy ou ao escalar | 6, processos: sessão na memória | escale para 2 réplicas e alterne entre elas |
| rollout lento, requisições cortadas no deploy | 9, descartabilidade: SIGTERM ignorado | `time docker stop` no container |
| imagem diferente para cada ambiente | 3, config: valores embutidos no build | `docker history` e procure `ENV` com valores de produção |
| disco do nó enchendo | 11, logs: arquivo dentro do container | `kubectl exec` e `du` no diretório de logs |
| bug que só aparece em produção | 10, paridade: banco ou versão diferentes em dev | compare as versões dos serviços de apoio |
| migração rodada à mão e esquecida | 12, processos admin fora do pipeline | rode a migração como Job no deploy |

## Teste seu entendimento

<details>
<summary>Uma aplicação guarda a sessão do usuário num dicionário em memória. Que problema aparece quando o HPA sobe a segunda réplica?</summary>
<p>Cada réplica tem a própria memória, e o Service distribui as requisições entre elas. O usuário que logou na réplica 1 chega deslogado na réplica 2. A sessão precisa ir para um serviço de apoio, como Redis ou o banco.</p>
</details>

<details>
<summary>Por que um container que ignora SIGTERM atrasa todo rollout do Deployment?</summary>
<p>Porque cada Pod antigo só sai depois do prazo de encerramento, quando recebe SIGKILL. Com 30 s de prazo e 10 réplicas trocadas uma a uma, são minutos de espera, e as requisições em andamento são cortadas no meio.</p>
</details>

<details>
<summary>Gerar uma imagem por ambiente, com a URL do banco já embutida, viola qual fator?</summary>
<p>O 3, config, e indiretamente o 5, build, release, run. O artefato deveria ser o mesmo em todos os ambientes, recebendo a configuração na hora de rodar. Assim, o que foi testado em staging é exatamente o que vai para produção.</p>
</details>
