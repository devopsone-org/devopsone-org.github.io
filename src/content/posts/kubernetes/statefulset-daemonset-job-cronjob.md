---
title: "StatefulSet, DaemonSet, Job e CronJob"
description: "Quando usar StatefulSet, DaemonSet, Job e CronJob no lugar de um Deployment."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/deployments-e-replicasets, kubernetes/volumes-persistentes]
related: [kubernetes/services-e-tipos, kubernetes/scheduling-affinity-taints-tolerations]
fontes:
  - { titulo: "Kubernetes: StatefulSets", url: "https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/" }
  - { titulo: "Kubernetes: DaemonSet", url: "https://kubernetes.io/docs/concepts/workloads/controllers/daemonset/" }
  - { titulo: "Kubernetes: CronJob", url: "https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/" }
---

![Lista animada numerada de controllers: Deployment para Pods intercambiáveis, StatefulSet para nome e disco fixos, DaemonSet para um Pod por nó, Job para tarefas que terminam e CronJob para Jobs agendados](./img/workloads-lista.gif)

## Em 30 segundos

- **Deployment**: réplicas intercambiáveis. É o padrão para aplicações sem estado.
- **StatefulSet**: cada réplica tem nome, DNS e disco próprios, que sobrevivem à recriação.
- **DaemonSet**: um Pod por nó. **Job**: roda até terminar. **CronJob**: cria Jobs num horário.

## Deployment não é solução universal

O Deployment é excelente para aplicações **stateless**, em que os Pods são intercambiáveis e a identidade individual não importa. Para outros padrões, existem controllers específicos.

## StatefulSet

Para workloads que precisam de identidade estável: nome previsível, DNS próprio por réplica e um volume associado a cada uma.

```yaml
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  serviceName: db          # Service headless que dá o DNS de cada réplica
  replicas: 3
  selector:
    matchLabels:
      app: db
  template:
    metadata:
      labels:
        app: db
    spec:
      containers:
        - name: nginx
          image: nginx:1.27
          volumeMounts:
            - name: dados
              mountPath: /usr/share/nginx/html
  volumeClaimTemplates:      # um PVC por réplica
    - metadata:
        name: dados
      spec:
        accessModes: ["ReadWriteOnce"]
        resources:
          requests:
            storage: 1Gi
```

O que o StatefulSet garante:

- **Nomes ordinais**: `db-0`, `db-1`, `db-2`, criados em ordem e removidos na ordem inversa.
- **DNS estável** via Service headless (`clusterIP: None`): `db-1.db.default.svc.cluster.local` sempre aponta para o `db-1`, mesmo que o IP mude.
- **Volume por réplica**: o PVC `dados-db-1` volta a ser montado no `db-1` recriado, mesmo em outro nó.

> StatefulSet não transforma um banco de dados em cluster de alta disponibilidade. Ele só garante identidade e armazenamento estáveis; a replicação continua sendo responsabilidade do próprio banco ou de um operador (CloudNativePG, Strimzi, Percona).

Outro detalhe: apagar o StatefulSet não apaga os PVCs. É proposital, para não perder dados por engano, mas significa que o disco continua cobrado até alguém removê-lo.

## DaemonSet

Garante um Pod em cada nó elegível do cluster. É o controller dos agentes de infraestrutura: coleta de logs (Fluent Bit), métricas (node-exporter), segurança (Falco) e o próprio plugin de rede (Cilium, kindnet). Quando um nó novo entra no cluster, o DaemonSet cria o Pod nele automaticamente.

"Elegível" é a palavra importante: um nó com taint só recebe o Pod do DaemonSet se ele tiver a toleration. É por isso que agentes de log costumam tolerar o taint do control plane.

## Job

Executa uma tarefa até a conclusão (migração, processamento em lote, relatório) e termina.

```yaml
apiVersion: batch/v1
kind: Job
metadata:
  name: lote
spec:
  completions: 3       # quantas execuções bem-sucedidas são necessárias
  parallelism: 2       # quantas rodam ao mesmo tempo
  backoffLimit: 3      # quantas falhas até desistir
  ttlSecondsAfterFinished: 3600
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: tarefa
          image: busybox:1.36
          command: ["sh", "-c", "echo processando; sleep 3"]
```

O `ttlSecondsAfterFinished` apaga o Job e os Pods uma hora depois de terminar, o que evita acumular milhares de Pods `Completed` no cluster.

## CronJob

Cria Jobs num horário, com a mesma sintaxe do cron do Linux.

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: backup-diario
spec:
  schedule: "0 3 * * *"
  timeZone: "America/Fortaleza"
  concurrencyPolicy: Forbid
  successfulJobsHistoryLimit: 3
  failedJobsHistoryLimit: 3
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: OnFailure
          containers:
            - name: backup
              image: minha-app:backup
```

Sem `timeZone`, o horário segue o fuso do kube-controller-manager, que costuma ser UTC: o "backup das 3h" roda à meia-noite no horário de Brasília. O `concurrencyPolicy: Forbid` impede que um backup comece enquanto o anterior ainda está rodando.

## Na prática: os quatro controllers com kind

Precisa de [kind](https://kind.sigs.k8s.io/) com um control plane e dois workers (o arquivo `kind-3nos.yaml` está no post de [[scheduling-affinity-taints-tolerations|scheduling]]). Aplique o StatefulSet acima, junto com o Service headless:

```yaml
apiVersion: v1
kind: Service
metadata:
  name: db
spec:
  clusterIP: None
  selector:
    app: db
  ports:
    - port: 80
```

```console
$ kubectl get pods -l app=db -o wide
NAME   STATUS    NODE
db-0   Running   lab-worker
db-1   Running   lab-worker2
db-2   Running   lab-worker

$ kubectl get pvc
NAME         STATUS   CAPACITY
dados-db-0   Bound    1Gi
dados-db-1   Bound    1Gi
dados-db-2   Bound    1Gi
```

Grave algo no volume do `db-1`, apague o Pod e veja o que volta:

```console
$ kubectl exec db-1 -- sh -c 'echo "sou o db-1" > /usr/share/nginx/html/index.html'
$ kubectl delete pod db-1
$ kubectl exec db-1 -- cat /usr/share/nginx/html/index.html
sou o db-1

$ kubectl run dns --rm -i --image=busybox:1.36 --restart=Never -- nslookup db-1.db.default.svc.cluster.local
Name:    db-1.db.default.svc.cluster.local
Address: 10.244.1.12
```

Mesmo nome, mesmo volume, mesmo DNS. Agora um DaemonSet simples num cluster de 3 nós:

```console
$ kubectl get ds agente
NAME     DESIRED   CURRENT   READY   UP-TO-DATE   AVAILABLE
agente   2         2         2       2            2
```

Dois, não três: o control plane tem taint e o DaemonSet não tem a toleration. E o Job do exemplo, com 3 execuções e 2 em paralelo:

```console
$ kubectl get job lote
NAME   COMPLETIONS   DURATION
lote   3/3           13s
```

Para limpar: `kind delete cluster --name lab`. Apagar o cluster também apaga os volumes; num cluster de verdade, lembre de apagar os PVCs.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| StatefulSet parado no `db-0` | o `db-0` não fica Ready; a criação é ordenada | `kubectl describe pod db-0`; considere `podManagementPolicy: Parallel` |
| PVC do StatefulSet `Pending` | StorageClass inexistente ou sem provisionador | `kubectl describe pvc` |
| DaemonSet com menos Pods que nós | taints sem toleration | `kubectl describe node \| grep Taints` |
| milhares de Pods `Completed` | Jobs sem limpeza | `ttlSecondsAfterFinished` e os limites de histórico do CronJob |
| backup rodou 3 horas antes | CronJob sem `timeZone`, seguindo UTC | `kubectl get cronjob -o yaml` |
| Job processou o mesmo item duas vezes | retry depois de falha parcial | torne a tarefa idempotente |

Sempre que possível, faça as tarefas de Job e CronJob idempotentes. Falhas e retries podem executar a mesma tarefa mais de uma vez, e o sistema precisa aguentar isso sem efeito duplicado.

## Teste seu entendimento

<details>
<summary>O Pod <code>db-2</code> de um StatefulSet foi recriado em outro nó. Ele perde os dados?</summary>
<p>Não, desde que o storage permita montar o volume no outro nó (um disco de rede, por exemplo). O PVC <code>dados-db-2</code> continua associado ao <code>db-2</code> e é montado de novo. Com storage local ao nó, o Pod fica preso àquele nó.</p>
</details>

<details>
<summary>Um cluster tem 5 nós, mas o DaemonSet de logs mostra <code>DESIRED 4</code>. Por quê?</summary>
<p>Algum nó não é elegível, quase sempre por um taint (como o do control plane) que o DaemonSet não tolera, ou por um <code>nodeSelector</code> no template.</p>
</details>

<details>
<summary>Qual a diferença entre <code>completions</code> e <code>parallelism</code> num Job?</summary>
<p><code>completions</code> é quantas execuções precisam terminar com sucesso. <code>parallelism</code> é quantas podem rodar ao mesmo tempo.</p>
</details>
