---
title: "Deployments e ReplicaSets"
description: "Como o Kubernetes garante réplicas e rollouts de aplicações usando Deployment e ReplicaSet."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/introducao-a-pods]
related: [cloud/cicd-estrategias-blue-green-canary-rolling, kubernetes/horizontal-pod-autoscaler, kubernetes/probes-e-resource-limits]
fontes:
  - { titulo: "Kubernetes: Deployments", url: "https://kubernetes.io/docs/concepts/workloads/controllers/deployment/" }
  - { titulo: "Kubernetes: ReplicaSet", url: "https://kubernetes.io/docs/concepts/workloads/controllers/replicaset/" }
  - { titulo: "Kubernetes: Performing a Rolling Update", url: "https://kubernetes.io/docs/tutorials/kubernetes-basics/update/update-intro/" }
---

![Terminal animado: kubectl set image atualiza o Deployment, rollout status acompanha a troca dos Pods, get rs mostra o ReplicaSet novo com 3 réplicas e o antigo com 0, e rollout undo volta à versão anterior](./img/rollout-rollback.gif)

## Em 30 segundos

- O **ReplicaSet** mantém N cópias de um Pod. O **Deployment** gerencia ReplicaSets, e é isso que permite rollout e rollback.
- Cada mudança no template do Pod cria um ReplicaSet novo. O antigo fica com 0 réplicas, guardado para o rollback.
- O rolling update troca os Pods aos poucos. Com `maxUnavailable: 0` e uma readiness probe, o usuário não percebe a troca.

## Por que não gerenciar Pods diretamente?

Pods são efêmeros: se um nó cai ou o Pod é apagado, ele não volta sozinho. Para manter um número fixo de réplicas rodando, usamos um **Deployment**, que por sua vez cria e controla um **ReplicaSet**.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: nginx
          image: nginx:1.27
          ports:
            - containerPort: 80
```

## Deployment vs ReplicaSet

- O **ReplicaSet** garante que N réplicas de um Pod estejam sempre rodando. Se um Pod some, ele cria outro.
- O **Deployment** gerencia ReplicaSets: cada versão do template do Pod vira um ReplicaSet, e o Deployment controla a passagem de um para o outro.

O nome dos objetos mostra essa hierarquia: o Deployment `web` cria o ReplicaSet `web-d8594cd77`, que cria os Pods `web-d8594cd77-x2k4q`. O sufixo do meio é um hash do template do Pod. Você raramente cria um ReplicaSet à mão.

## Rolling update

Por padrão, o Kubernetes faz um **rolling update**: sobe Pods novos e derruba os antigos aos poucos, respeitando dois limites.

```yaml
strategy:
  type: RollingUpdate
  rollingUpdate:
    maxSurge: 1
    maxUnavailable: 0
```

| Parâmetro | Significado | Padrão |
|---|---|---|
| `maxSurge` | quantos Pods podem existir **acima** do desejado durante a troca | 25% |
| `maxUnavailable` | quantos Pods podem ficar **indisponíveis** durante a troca | 25% |

![Animação com duas raias, ReplicaSet v1 e ReplicaSet v2, num Deployment de 2 réplicas com maxSurge 1 e maxUnavailable 0: um Pod v2 sobe e fica Ready antes de um v1 ser removido, e assim por diante; o painel de Pods prontos vai de 2/0 a 0/2 sem nunca cair abaixo de 2, e uma marca vermelha mostra que v1 e v2 atendem juntas durante a troca](./img/rolling-update.gif)

Com `maxUnavailable: 0`, a capacidade nunca cai abaixo do desejado, mas o cluster precisa de espaço para o Pod extra. Com `maxSurge: 0` e `maxUnavailable: 1`, o rollout cabe num cluster apertado, mas trabalha com uma réplica a menos.

O rolling update só é seguro com uma [[probes-e-resource-limits|readiness probe]]. Sem ela, o Pod novo é considerado pronto assim que o container inicia, e o Pod antigo é derrubado antes de a aplicação nova estar de fato respondendo.

A outra estratégia é `Recreate`: derruba todos os Pods antigos e só então sobe os novos. Tem downtime, mas evita duas versões rodando ao mesmo tempo, o que às vezes é necessário por causa de schema de banco.

## Na prática: rollout e rollback com kind

Precisa de [kind](https://kind.sigs.k8s.io/) e `kubectl`. Os hashes dos nomes vão ser diferentes.

```bash
kind create cluster --name lab
kubectl create deployment web --image=nginx:1.27 --replicas=3
kubectl annotate deploy/web kubernetes.io/change-cause="nginx 1.27"
```

Atualize a imagem e acompanhe:

```console
$ kubectl set image deploy/web nginx=nginx:1.28
deployment.apps/web image updated

$ kubectl annotate deploy/web kubernetes.io/change-cause="nginx 1.28" --overwrite

$ kubectl rollout status deploy/web
Waiting for deployment "web" rollout to finish: 1 out of 3 new replicas have been updated...
Waiting for deployment "web" rollout to finish: 2 out of 3 new replicas have been updated...
Waiting for deployment "web" rollout to finish: 1 old replicas are pending termination...
deployment "web" successfully rolled out

$ kubectl get rs -l app=web
NAME             DESIRED   CURRENT   READY   AGE
web-6cfd89b7c8   3         3         3       31s
web-d8594cd77    0         0         0       48s
```

Os dois ReplicaSets continuam existindo. O antigo, com zero réplicas, é o caminho de volta:

```console
$ kubectl rollout history deploy/web
REVISION  CHANGE-CAUSE
1         nginx 1.27
2         nginx 1.28

$ kubectl rollout undo deploy/web
deployment.apps/web rolled back

$ kubectl get rs -l app=web
NAME             DESIRED   CURRENT   READY   AGE
web-6cfd89b7c8   0         0         0       35s
web-d8594cd77    3         3         3       52s
```

O rollback não baixou nada nem recriou o ReplicaSet: só inverteu as réplicas entre os dois. A quantidade de ReplicaSets antigos guardados é controlada por `spec.revisionHistoryLimit` (padrão 10).

Para limpar: `kind delete cluster --name lab`.

Em produção, prefira que o rollback também passe pelo Git ou pelo pipeline. Um `rollout undo` manual deixa o cluster diferente do que está declarado no repositório, e a próxima sincronização pode desfazer o rollback.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `rollout status` parado em "1 out of 3 new replicas" | Pod novo não fica Ready (imagem errada, readiness falhando) | `kubectl get pods`, `kubectl describe pod` |
| `ImagePullBackOff` no Pod novo | tag inexistente ou registry privado sem credencial | eventos do Pod |
| rollout preso e sem erro | falta capacidade para o `maxSurge` | Pods `Pending`, evento `FailedScheduling` |
| erros 502 durante o deploy | sem readiness probe ou app sem desligamento gracioso | adicione readiness e trate o SIGTERM |
| `rollout history` sem descrição | ninguém preencheu o `change-cause` | anote no pipeline a cada deploy |

O Deployment também tem um prazo: se o rollout não progredir em `progressDeadlineSeconds` (padrão 600), ele ganha a condição `Progressing=False` com o motivo `ProgressDeadlineExceeded`. É esse sinal que o pipeline deve usar para falhar o deploy e disparar o rollback.

## Teste seu entendimento

<details>
<summary>Você mudou só uma variável de ambiente no Deployment. Um ReplicaSet novo é criado?</summary>
<p>Sim. Qualquer mudança no <code>spec.template</code> muda o hash do template e gera um ReplicaSet novo, com um rollout. Mudar só <code>replicas</code> não cria ReplicaSet, porque não altera o template.</p>
</details>

<details>
<summary>Com 3 réplicas, <code>maxSurge: 1</code> e <code>maxUnavailable: 0</code>, qual o máximo de Pods durante o rollout?</summary>
<p>Quatro. Sempre existem pelo menos 3 Pods prontos, e no máximo um a mais enquanto o novo sobe.</p>
</details>

<details>
<summary>Por que o <code>rollout undo</code> é tão rápido?</summary>
<p>Porque o ReplicaSet da versão anterior ainda existe, só com zero réplicas. O rollback reescala esse ReplicaSet, e as imagens antigas costumam estar em cache nos nós.</p>
</details>
