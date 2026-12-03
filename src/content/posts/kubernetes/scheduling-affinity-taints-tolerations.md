---
title: "Scheduling: Affinity, Taints e Tolerations"
description: "Como influenciar onde o Kubernetes coloca cada Pod, além do comportamento padrão do scheduler."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/arquitetura-do-cluster, kubernetes/introducao-a-pods]
related: [kubernetes/probes-e-resource-limits, cloud/alta-disponibilidade-e-escalabilidade]
fontes:
  - { titulo: "Kubernetes: Taints and Tolerations", url: "https://kubernetes.io/docs/concepts/scheduling-eviction/taint-and-toleration/" }
  - { titulo: "Kubernetes: Assigning Pods to Nodes", url: "https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/" }
  - { titulo: "Kubernetes: Pod Topology Spread Constraints", url: "https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/" }
---

![Diagrama animado: o Pod web, que exige disk=ssd, passa pelo Scheduler; a ligação para o node-b, com disco hdd, e para o node-gpu, que tem taint, aparecem bloqueadas em vermelho; o tráfego segue só para o node-a, que tem o label disk=ssd](./img/scheduling-taint.gif)

## Em 30 segundos

- O Scheduler faz duas etapas: **filtra** os nós onde o Pod não pode rodar e **pontua** os que sobraram.
- **Affinity** e `nodeSelector` atraem o Pod para certos nós. **Taints** repelem Pods de um nó, a menos que o Pod tenha a **toleration**.
- Toleration só permite. Para mandar um Pod para nós dedicados, combine taint, toleration **e** affinity.

## O que o Scheduler faz

O **Scheduler** escolhe o nó de cada Pod ainda sem nó, em duas fases:

1. **Filtragem**: descarta os nós impossíveis. Falta de CPU ou memória para os requests, `nodeSelector` que não casa, taint sem toleration, porta do host ocupada, volume preso em outra zona.
2. **Pontuação**: ordena os nós restantes. Preferências de affinity, espalhamento das réplicas, nós menos ocupados e imagens já em cache somam pontos.

O Pod vai para o nó com mais pontos. Se nenhum nó passar na filtragem, o Pod fica `Pending`, e o evento `FailedScheduling` diz quantos nós foram descartados e por quê.

## Resource requests no scheduling

```yaml
resources:
  requests:
    cpu: "500m"
    memory: "512Mi"
```

O scheduler usa **requests**, não o uso real, para decidir se um nó tem espaço. Requests altos demais desperdiçam capacidade; requests baixos demais lotam o nó com Pods que, sob carga, disputam CPU e memória.

## nodeSelector e Node Affinity

```yaml
nodeSelector:
  disk: ssd
```

```yaml
affinity:
  nodeAffinity:
    requiredDuringSchedulingIgnoredDuringExecution:
      nodeSelectorTerms:
        - matchExpressions:
            - key: disk
              operator: In
              values: ["ssd"]
    preferredDuringSchedulingIgnoredDuringExecution:
      - weight: 50
        preference:
          matchExpressions:
            - key: topology.kubernetes.io/zone
              operator: In
              values: ["sa-east-1a"]
```

O `nodeSelector` é a forma simples de exigir um label. A Node Affinity permite operadores (`In`, `NotIn`, `Exists`) e preferências com peso. O nome longo diz o comportamento: `required...DuringScheduling` é filtro, `preferred...` é pontuação, e `IgnoredDuringExecution` quer dizer que mudar o label do nó depois não remove Pods que já estão lá.

## Pod Affinity, Anti-Affinity e espalhamento

```yaml
affinity:
  podAntiAffinity:
    requiredDuringSchedulingIgnoredDuringExecution:
      - labelSelector:
          matchLabels:
            app: minha-app
        topologyKey: "kubernetes.io/hostname"
```

- **Pod Affinity**: aproxima Pods de outros Pods, como uma aplicação perto do cache.
- **Pod Anti-Affinity**: separa réplicas entre nós ou zonas. Se um nó cair, nem todas as réplicas caem junto.

Para espalhar réplicas de forma equilibrada, o recurso mais moderno é o `topologySpreadConstraints`:

```yaml
topologySpreadConstraints:
  - maxSkew: 1
    topologyKey: topology.kubernetes.io/zone
    whenUnsatisfiable: ScheduleAnyway
    labelSelector:
      matchLabels:
        app: minha-app
```

Com `maxSkew: 1`, a diferença de réplicas entre duas zonas nunca passa de um.

## Taints e Tolerations

Funcionam ao contrário da affinity: um **taint** marca um nó para repelir Pods que não tenham a **toleration** compatível.

```bash
kubectl taint nodes node-gpu workload=gpu:NoSchedule
```

```yaml
tolerations:
  - key: "workload"
    operator: "Equal"
    value: "gpu"
    effect: "NoSchedule"
```

| Efeito | O que faz |
|---|---|
| `NoSchedule` | Pods sem toleration não são agendados no nó |
| `PreferNoSchedule` | o scheduler evita o nó, mas usa se não houver outro |
| `NoExecute` | além de não agendar, despeja os Pods sem toleration que já estão lá |

Macete: **taint repele, toleration tolera**. A toleration não puxa o Pod para o nó; só tira o impedimento. Para nós dedicados (GPU, por exemplo), use os três juntos: o taint afasta os outros Pods, a toleration permite os de GPU, e a affinity garante que eles vão para lá.

O próprio cluster usa taints: o control plane tem `node-role.kubernetes.io/control-plane:NoSchedule`, e nós com problema recebem taints como `node.kubernetes.io/not-ready:NoExecute`.

## Na prática: filtragem com kind

Precisa de [kind](https://kind.sigs.k8s.io/) com 3 nós:

```yaml
# kind-3nos.yaml
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
  - role: control-plane
  - role: worker
  - role: worker
```

```bash
kind create cluster --name lab --config kind-3nos.yaml
kubectl label node lab-worker disk=ssd
kubectl taint node lab-worker2 workload=gpu:NoSchedule
```

Crie um Pod que exige SSD e outro que tenta ir para o nó com taint:

```yaml
# sched.yaml
apiVersion: v1
kind: Pod
metadata:
  name: web-ssd
spec:
  nodeSelector:
    disk: ssd
  containers:
    - name: nginx
      image: nginx:1.27
---
apiVersion: v1
kind: Pod
metadata:
  name: quer-gpu
spec:
  nodeSelector:
    kubernetes.io/hostname: lab-worker2
  containers:
    - name: nginx
      image: nginx:1.27
```

```console
$ kubectl apply -f sched.yaml
$ kubectl get pods -o wide
NAME       READY   STATUS    NODE
web-ssd    1/1     Running   lab-worker
quer-gpu   0/1     Pending   <none>

$ kubectl describe pod quer-gpu | grep FailedScheduling
Warning  FailedScheduling  default-scheduler  0/3 nodes are available:
  1 node(s) didn't match Pod's node affinity/selector,
  1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: },
  1 node(s) had untolerated taint {workload: gpu}.
```

A mensagem mostra a filtragem nó a nó: um não casou com o selector, e os outros dois tinham taints sem toleration. Adicione a toleration ao Pod e ele sobe no `lab-worker2`.

Para limpar: `kind delete cluster --name lab`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| Pod `Pending` com `Insufficient cpu` | requests maiores que o espaço livre | `kubectl describe node`, seção `Allocated resources` |
| `didn't match Pod's node affinity/selector` | label ausente ou com valor diferente | `kubectl get nodes --show-labels` |
| `had untolerated taint` | falta toleration, ou ela não casa em chave, valor e efeito | `kubectl describe node \| grep Taints` |
| todas as réplicas no mesmo nó | sem anti-affinity nem topology spread | `kubectl get pods -o wide` |
| Pod com toleration rodando em nó comum | toleration sem affinity | adicione node affinity para o nó dedicado |
| Pods despejados de repente | taint `NoExecute` aplicado ao nó | eventos `TaintManagerEviction` |

## Teste seu entendimento

<details>
<summary>Um Pod tem a toleration para <code>workload=gpu:NoSchedule</code>. Ele vai obrigatoriamente para o nó de GPU?</summary>
<p>Não. A toleration só remove o impedimento. Sem uma affinity para o nó de GPU, o scheduler pode colocá-lo em qualquer nó comum.</p>
</details>

<details>
<summary>Qual a diferença entre <code>requiredDuringScheduling</code> e <code>preferredDuringScheduling</code>?</summary>
<p>O <code>required</code> é filtro: se nenhum nó atender, o Pod fica Pending. O <code>preferred</code> é pontuação: o scheduler tenta, mas usa outro nó se precisar.</p>
</details>

<details>
<summary>Você mudou o label <code>disk=ssd</code> de um nó para <code>disk=hdd</code>. Os Pods que exigem SSD saem dele?</summary>
<p>Não. O sufixo <code>IgnoredDuringExecution</code> significa que a regra só vale no momento do agendamento. Os Pods continuam lá até serem recriados.</p>
</details>
