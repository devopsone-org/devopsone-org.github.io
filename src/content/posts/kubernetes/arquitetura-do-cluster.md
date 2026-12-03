---
title: "Kubernetes: arquitetura do cluster"
description: "Como Control Plane e Worker Nodes trabalham juntos para reconciliar o estado desejado com o estado real."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [docker/dockerfile-multi-stage-build]
related: [kubernetes/cni-csi-cri-interfaces-do-kubernetes, kubernetes/introducao-a-pods, kubernetes/scheduling-affinity-taints-tolerations]
fontes:
  - { titulo: "Kubernetes: Componentes do Kubernetes", url: "https://kubernetes.io/pt-br/docs/concepts/overview/components/" }
  - { titulo: "Kubernetes: Cluster Architecture", url: "https://kubernetes.io/docs/concepts/architecture/" }
  - { titulo: "Kubernetes Blog: Don't Panic, Kubernetes and Docker", url: "https://kubernetes.io/blog/2020/12/02/dont-panic-kubernetes-and-docker/" }
---

![Animação passo a passo de um kubectl apply: o kubectl envia ao API Server, que grava no etcd; o Controller Manager cria o ReplicaSet e os Pods, o Scheduler escolhe o nó, o kubelet roda o Pod e reporta o status Running](./img/k8s-apply-fluxo.gif)

## Em 30 segundos

- Você declara o **estado desejado** e o cluster trabalha sem parar para que o estado real fique igual a ele.
- Todo componente conversa com o **API Server**, e só ele lê e escreve no **etcd**. Ninguém chama ninguém diretamente.
- Cada peça faz uma coisa: o Scheduler só escolhe o nó, o kubelet só roda o que foi atribuído ao nó dele.

## Declarativo e reconciliação

O Kubernetes trabalha com **estado desejado**: você declara "quero 3 réplicas desta aplicação" e o cluster verifica continuamente se existem 3, criando ou removendo Pods quando necessário. Isso é o **reconciliation loop**: observar, comparar, agir, repetir.

A diferença em relação a um script imperativo aparece quando algo quebra. Um script que rodou `docker run` três vezes não percebe quando um container morre. Um controller percebe, porque ele não executou um comando e foi embora: ele continua comparando.

## Componentes do Control Plane

```
CONTROL PLANE
  API Server ←→ etcd
  Scheduler   Controller Manager
```

- **API Server**: porta de entrada de toda comunicação. Autentica, autoriza (RBAC), valida e grava. Todo componente fala com ele, nunca diretamente entre si.
- **etcd**: armazenamento chave-valor distribuído, consistente via Raft, que guarda o estado do cluster. Perder o etcd sem backup é perder o cluster.
- **Scheduler**: decide em qual nó cada Pod novo vai rodar, considerando recursos, restrições e afinidades. Ele só escolhe o nó; quem executa é o kubelet.
- **Controller Manager**: roda dezenas de controllers (Deployment, ReplicaSet, Node, Job, EndpointSlice...), cada um reconciliando um tipo de objeto.

## Componentes de cada Worker Node

- **kubelet**: agente que garante que os Pods atribuídos àquele nó estão rodando e saudáveis, e reporta o status ao API Server.
- **Container runtime**: executa os containers de fato (containerd, CRI-O).
- **kube-proxy**: implementa as regras de rede para que os Services encontrem seus Pods.

## O que acontece num kubectl apply

O GIF do topo mostra o caminho completo de um Deployment novo:

1. O `kubectl` envia o objeto ao **API Server**, que autentica, valida e grava no **etcd**.
2. O controller de Deployment, dentro do **Controller Manager**, percebe o objeto novo e cria um ReplicaSet. O controller de ReplicaSet cria os Pods, ainda sem nó.
3. O **Scheduler** percebe Pods com `nodeName` vazio, escolhe um nó para cada e grava essa decisão.
4. O **kubelet** do nó escolhido percebe que tem um Pod novo para ele e pede ao runtime, via CRI, para criar os containers.
5. O kubelet reporta o status (`Running`, `Ready`) de volta ao API Server.

Nenhum desses componentes recebeu uma ordem direta. Todos usam **watch**: ficam observando o API Server e reagem quando algo muda. É por isso que dá para reiniciar o Scheduler sem perder nada; quando ele volta, simplesmente continua de onde o estado está.

## As interfaces padronizadas

- **CNI (Container Network Interface)**: padroniza plugins de rede para Pods.
- **CSI (Container Storage Interface)**: padroniza a integração com sistemas de armazenamento.
- **CRI (Container Runtime Interface)**: padroniza a interface entre o kubelet e o runtime.

Essas interfaces são o motivo pelo qual o Kubernetes não depende de nenhum runtime, plugin de rede ou storage específico. O post sobre [[cni-csi-cri-interfaces-do-kubernetes|CNI, CSI e CRI]] detalha cada uma.

Kubernetes também não é a mesma coisa que Docker. O Docker é um ecossistema de containers; o Kubernetes é um orquestrador que, pelo CRI, roda imagens OCI com diferentes runtimes, sem precisar do Docker Engine.

## Na prática: enxergando o control plane

Com um cluster [kind](https://kind.sigs.k8s.io/), os componentes do control plane rodam como Pods no namespace `kube-system`:

```bash
kind create cluster --name lab
kubectl get pods -n kube-system
```

Você vai ver `etcd-lab-control-plane`, `kube-apiserver-...`, `kube-scheduler-...` e `kube-controller-manager-...`, além de um `kube-proxy` por nó.

Para ver a sequência do GIF acontecendo, acompanhe os eventos enquanto cria um Deployment:

```bash
kubectl get events -w &
kubectl create deployment web --image=nginx:1.27 --replicas=2
```

Os eventos aparecem na ordem da cadeia: `ScalingReplicaSet` (controller de Deployment), `SuccessfulCreate` (controller de ReplicaSet), `Scheduled` (scheduler), `Pulling`, `Created` e `Started` (kubelet).

E para ver que todo mundo fala com o API Server, aumente o nível de log do próprio `kubectl`:

```bash
kubectl get pods -v=6 2>&1 | grep GET
```

A saída mostra a requisição HTTP para `https://127.0.0.1:<porta>/api/v1/namespaces/default/pods`. O kubectl é só um cliente REST.

## Quando dá errado

| Sintoma | Componente provável | Como confirmar |
|---|---|---|
| Pods `Pending` sem nó | Scheduler (falta de recurso, taint, affinity) | `kubectl describe pod`, evento `FailedScheduling` |
| Deployment criado, nenhum ReplicaSet aparece | Controller Manager | `kubectl -n kube-system logs kube-controller-manager-...` |
| Pod atribuído ao nó, mas não sobe | kubelet ou runtime | `kubectl describe pod` e `journalctl -u kubelet` no nó |
| nó `NotReady` | kubelet parado ou CNI ausente | `kubectl describe node`, condições do nó |
| `kubectl` responde com timeout | API Server ou etcd | saúde do control plane, `/readyz` do API Server |

## Teste seu entendimento

<details>
<summary>O Scheduler cria o Pod no nó escolhido?</summary>
<p>Não. Ele só grava no API Server qual nó o Pod deve usar. Quem cria os containers é o kubelet daquele nó, que percebe a atribuição via watch.</p>
</details>

<details>
<summary>Se o Controller Manager ficar fora do ar por 5 minutos, os Pods que já estão rodando param?</summary>
<p>Não. Os Pods continuam rodando nos nós. O que para é a reconciliação: se um Pod morrer nesse intervalo, ninguém cria outro até o Controller Manager voltar.</p>
</details>

<details>
<summary>Por que o etcd é o componente que mais precisa de backup?</summary>
<p>Porque ele é o único que guarda estado. Todos os outros componentes podem ser recriados e reconstroem o que precisam lendo o etcd pelo API Server.</p>
</details>
