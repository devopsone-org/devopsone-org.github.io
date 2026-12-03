---
title: "Teste do Caos e Testes de Resiliência"
description: "Teste de carga e teste do caos: como descobrir o limite e o comportamento da aplicação antes que o cliente descubra."
date: 2026-10-17
updatedDate: 2026-12-02
prerequisites: [cloud/sre-confiabilidade-e-toil]
related: [cloud/incidentes-self-healing-e-postmortem-blameless, cloud/resiliencia-timeout-retry-circuit-breaker, kubernetes/probes-e-resource-limits]
fontes:
  - { titulo: "Principles of Chaos Engineering", url: "https://principlesofchaos.org/" }
  - { titulo: "Netflix TechBlog (Medium): The Netflix Simian Army", url: "https://netflixtechblog.com/the-netflix-simian-army-16e57fbab116" }
  - { titulo: "Chaos Mesh Documentation", url: "https://chaos-mesh.org/docs/" }
---

![Terminal animado de um experimento de caos no Kubernetes: apagar um Pod de três réplicas não gera nenhuma falha; congelar o nginx de um Pod gera cinco timeouts e o Pod fica 0/1 sem ser reiniciado; com uma réplica só, apagar o Pod gera quatro falhas](./img/caos-pod.gif)

## Em 30 segundos

- **Teste de carga** responde quanto a aplicação aguenta. **Teste do caos** responde o que acontece quando algo quebra.
- Um experimento de caos começa com uma **hipótese** sobre o comportamento normal, injeta uma falha pequena e controlada e compara o resultado.
- O tipo de falha importa: matar um processo de forma limpa é fácil de tolerar; um processo **travado**, que não morre nem responde, costuma revelar o que falta.

## Teste de carga

Simula muitos usuários para descobrir quantas requisições a aplicação aguenta antes de as falhas ou a latência passarem do aceitável. O **Locust**, em Python, descreve o comportamento de um usuário:

```python
from locust import HttpUser, task, between

class Usuario(HttpUser):
    wait_time = between(1, 3)

    @task
    def home(self):
        self.client.get("/")
```

```bash
locust -f locustfile.py --host https://minha-app.exemplo.com --headless -u 500 -r 20 -t 5m
```

Ao aumentar a carga, existe um ponto de quebra a partir do qual as falhas crescem em cascata: filas enchem, timeouts disparam retries, e os retries aumentam a carga.

> Depois do ponto de quebra o sistema tende a não se recuperar sozinho: as falhas continuam mesmo quando a carga para de subir.

O resultado é a entrada do **planejamento de capacidade** e pode rodar como etapa do [[integracao-entrega-e-implantacao-continuas|pipeline]], comparando cada versão com a anterior.

## Teste do caos

Em vez de esperar a falha, provoca-se uma de propósito: derrubar uma instância, adicionar latência na rede, encher um disco, bloquear o acesso ao banco. Um experimento bem conduzido segue quatro passos:

1. Define o **estado estável**: uma métrica que representa "funcionando", ligada aos SLOs.
2. Formula uma **hipótese**: "se um Pod cair, o serviço continua respondendo".
3. **Injeta a falha** com raio de impacto pequeno e um jeito rápido de abortar.
4. **Compara** com a hipótese e corrige o que divergiu.

## Na prática: três falhas, uma hipótese

Num cluster [kind](https://kind.sigs.k8s.io/), um Deployment `web` com 3 réplicas de nginx, um Service e uma readiness probe a cada 2 segundos. O estado estável é medido por uma sonda num Pod cliente, que faz uma requisição a cada 100 ms com timeout de 1 segundo:

```sh
# sonda.sh, roda dentro do Pod cliente
ok=0; f=0; fim=$(( $(date +%s) + $1 ))
while [ $(date +%s) -lt $fim ]; do
  if wget -T 1 -qO /dev/null http://web; then ok=$((ok+1)); else f=$((f+1)); echo "$(date +%T) falha"; fi
  sleep 0.1
done
echo "ok=$ok falhas=$f"
```

**Hipótese**: com 3 réplicas, a queda de um Pod não gera erro para o cliente.

**Experimento 1**, apagar um Pod durante 25 segundos de tráfego:

```console
$ kubectl delete pod web-77c7c978c6-gbqv4
ok=224 falhas=0
```

Nenhuma falha. Num delete normal, o Pod sai dos endpoints do Service e só depois recebe o sinal para parar.

**Experimento 2**, congelar o nginx de um Pod. O processo continua existindo, mas não responde, como numa aplicação travada num deadlock:

```console
$ kubectl exec web-77c7c978c6-lrttc -- sh -c 'kill -STOP $(pidof nginx)'
wget: download timed out
19:06:41 falha
...
19:06:47 falha
ok=220 falhas=5

$ kubectl get pods -l app=web
NAME                   READY   STATUS    RESTARTS   AGE
web-77c7c978c6-lrttc   0/1     Running   0          90s
web-77c7c978c6-nwh9q   1/1     Running   0          90s
web-77c7c978c6-rb2gd   1/1     Running   0          59s
```

Durante cerca de 6 segundos (3 falhas de readiness × 2 s), uma parte das requisições foi para o Pod travado e esperou o timeout. Depois ele saiu do Service. Mas continuou lá, `0/1`, com `RESTARTS 0`: sem uma **liveness probe**, ninguém reinicia um container travado, e o Deployment passa a rodar com 2 réplicas sem que nenhum alerta toque.

**Experimento 3**, a mesma coisa com uma réplica só:

```console
$ kubectl scale deploy web --replicas=1
$ kubectl delete pod web-77c7c978c6-nwh9q --wait=false
wget: can't connect to remote host (10.96.185.105): Connection refused
19:07:18 falha
wget: download timed out
...
ok=191 falhas=4
```

Até o Pod substituto ficar pronto, não havia para onde mandar as requisições.

**Resultado**: a hipótese se sustentou para a falha limpa e caiu para a falha travada. As correções saem direto do experimento: liveness probe no Deployment, alerta para réplicas indisponíveis e um PodDisruptionBudget que impeça ficar com menos de 2 réplicas numa manutenção.

## Ferramentas e onde rodar

| Ferramenta | Para quê |
|---|---|
| Chaos Mesh, LitmusChaos | experimentos declarativos no Kubernetes: matar Pods, latência, falha de DNS |
| AWS Fault Injection Service | falhas em EC2, ECS, EKS, RDS e na rede da AWS |
| `tc netem` | latência e perda de pacotes numa interface Linux |
| Toxiproxy | proxy que injeta latência e corte entre a aplicação e uma dependência |

Comece em staging, com um experimento por vez e um botão de abortar. Em produção, só depois que os experimentos em staging viraram rotina e com raio de impacto limitado (uma réplica, uma porcentagem do tráfego).

## Como os dois se complementam

| Teste | Pergunta que responde | Alimenta |
|---|---|---|
| Carga | quanto a aplicação aguenta? | planejamento de capacidade, limites de autoscaling |
| Caos | o que acontece quando algo falha? | probes, timeouts, retries, runbooks |

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| Pod travado continua `Running` e `0/1` | só readiness, sem liveness probe | `kubectl describe pod`: nenhuma `Liveness` configurada |
| erros a cada deploy, mesmo com várias réplicas | app encerra antes de sair do Service | `preStop` com uma pausa curta e tratamento de SIGTERM |
| teste de carga derruba outros sistemas | ambiente compartilhado ou dependências reais | rodar em ambiente isolado ou com mocks das dependências |
| experimento de caos vira incidente | raio de impacto grande e sem forma de abortar | limite de alvos e um comando de rollback testado antes |
| número de falhas varia muito entre execuções | sonda com intervalo grande ou timeout alto | timeout menor que a meta de latência e mais requisições |

## Teste seu entendimento

<details>
<summary>No experimento 2, por que a readiness probe não resolveu o problema sozinha?</summary>
<p>A readiness tira o Pod do Service, mas não reinicia o container. Quem reinicia é a liveness probe. Sem ela, o Pod travado ficou indefinidamente <code>0/1</code>, e o serviço rodando com uma réplica a menos.</p>
</details>

<details>
<summary>Por que apagar um Pod com <code>kubectl delete</code> não gerou nenhuma falha?</summary>
<p>Porque o delete é gracioso: o Pod é removido dos endpoints do Service e recebe SIGTERM, com tempo para terminar as requisições em andamento. É a falha mais fácil de tolerar, e por isso testar só ela dá uma falsa sensação de segurança.</p>
</details>

<details>
<summary>Qual é a primeira coisa a definir num experimento de caos?</summary>
<p>O estado estável: a métrica que mostra que o sistema está funcionando, como taxa de sucesso e latência. Sem ela, não dá para dizer se a falha injetada teve impacto.</p>
</details>
