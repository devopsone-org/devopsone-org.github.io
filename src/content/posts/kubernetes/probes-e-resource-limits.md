---
title: "Probes e resource limits: Pods saudáveis e previsíveis"
description: "Liveness, readiness, startup probes e como requests/limits afetam scheduling e estabilidade."
date: 2026-09-27
updatedDate: 2026-12-01
prerequisites: [kubernetes/introducao-a-pods]
related: [kubernetes/services-e-tipos, kubernetes/horizontal-pod-autoscaler, cloud/incidentes-self-healing-e-postmortem-blameless]
fontes:
  - { titulo: "Kubernetes: Configure Liveness, Readiness and Startup Probes", url: "https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/" }
  - { titulo: "Kubernetes: Resource Management for Pods and Containers", url: "https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/" }
  - { titulo: "Kubernetes: Pod Quality of Service Classes", url: "https://kubernetes.io/docs/concepts/workloads/pods/pod-qos/" }
---

![Diagrama animado: o cliente chega ao Service, que envia tráfego para os Pods A e B, ambos Ready; o Pod C responde 503 na readiness e a ligação até ele aparece bloqueada em vermelho](./img/readiness-probe.gif)

## Em 30 segundos

- **Readiness** falhou: o Pod para de receber tráfego, mas não é reiniciado. **Liveness** falhou: o container é reiniciado.
- **Startup** segura as outras duas enquanto a aplicação ainda está subindo.
- **Requests** decidem onde o Pod cabe; **limits** decidem quando ele é contido. Estourar memória mata o container (OOMKilled); estourar CPU só deixa ele mais lento.

## Probes: os três tipos

O kubelet usa **probes** para decidir se um container está vivo, pronto para receber tráfego ou ainda inicializando.

```yaml
spec:
  containers:
    - name: app
      livenessProbe:
        httpGet:
          path: /healthz
          port: 8080
        periodSeconds: 10
        failureThreshold: 3
      readinessProbe:
        httpGet:
          path: /ready
          port: 8080
        periodSeconds: 5
      startupProbe:
        httpGet:
          path: /healthz
          port: 8080
        failureThreshold: 30
        periodSeconds: 2
```

| Probe | Se falhar | Use para |
|---|---|---|
| **livenessProbe** | o kubelet **reinicia** o container | deadlock, processo travado sem saída |
| **readinessProbe** | o Pod é marcado como não pronto e **sai do balanceamento** do Service | aquecendo cache, dependência temporariamente fora, sobrecarga |
| **startupProbe** | depois de `failureThreshold × periodSeconds`, reinicia | aplicação com boot lento (aqui, até 60 s) |

Enquanto a startup probe não passa, liveness e readiness ficam suspensas. Isso substitui o velho truque de colocar um `initialDelaySeconds` enorme na liveness.

Além de `httpGet`, existem `tcpSocket` (a porta aceita conexão?), `exec` (um comando retorna 0?) e `grpc`.

### O erro mais comum

Confundir liveness com readiness. Uma liveness probe que consulta o banco de dados reinicia **todos** os Pods quando o banco oscila, e o reinício não conserta o banco. O resultado é um incidente maior que o original. Regra prática:

- a **liveness** verifica só o próprio processo (ele responde?);
- a **readiness** pode considerar dependências (consigo atender agora?).

## Requests e Limits

```yaml
spec:
  containers:
    - name: app
      resources:
        requests:
          cpu: "250m"
          memory: "256Mi"
        limits:
          memory: "512Mi"
```

- **requests**: o que o scheduler reserva ao escolher o nó. Um Pod só é agendado onde a soma dos requests ainda cabe. Também é a base de cálculo do [[horizontal-pod-autoscaler|HPA]].
- **limits**: o teto. Passar do limit de memória gera **OOMKilled**; passar do de CPU gera *throttling*, e o container fica mais lento sem morrer.

![Terminal animado: um Pod com limit de 128Mi é aplicado; em segundos o kubectl get pod mostra o status OOMKilled, e o describe mostra o container Terminated com Reason OOMKilled e Exit Code 137, ou seja, morto por SIGKILL](./img/oomkilled.gif)

Repare que o exemplo não tem limit de CPU. Essa é uma escolha comum: o throttling de CPU aumenta a latência de forma difícil de diagnosticar, enquanto o request já garante a parte justa de cada Pod quando o nó está disputado. Limit de memória, por outro lado, é quase obrigatório.

A combinação de requests e limits define a **classe de QoS**, que decide quem é despejado primeiro quando o nó fica sem memória:

| Classe | Quando | Despejado |
|---|---|---|
| `Guaranteed` | requests = limits para CPU e memória em todos os containers | por último |
| `Burstable` | tem algum request ou limit, sem ser Guaranteed | no meio |
| `BestEffort` | nenhum request nem limit | primeiro |

## Na prática: laboratório com kind

Precisa de [kind](https://kind.sigs.k8s.io/) e `kubectl`. Os nomes e IPs da sua saída vão ser diferentes.

Crie um Deployment de nginx cuja readiness depende do arquivo `index.html`:

```yaml
# api.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 3
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
        - name: nginx
          image: nginx:1.27
          readinessProbe:
            httpGet:
              path: /index.html
              port: 80
            periodSeconds: 3
            failureThreshold: 1
          resources:
            requests:
              cpu: 50m
              memory: 64Mi
            limits:
              memory: 128Mi
```

```bash
kind create cluster --name lab
kubectl apply -f api.yaml
kubectl expose deployment api --port=80
```

Agora quebre a readiness de **um** Pod, removendo o arquivo que a probe consulta:

```bash
POD=$(kubectl get pod -l app=api -o name | head -1)
kubectl exec $POD -- mv /usr/share/nginx/html/index.html /tmp/
```

Em poucos segundos:

```console
$ kubectl get pods -l app=api
NAME                  READY   STATUS    RESTARTS   AGE
api-65b8d4f68-cjx9k   0/1     Running   0          29s
api-65b8d4f68-t8zpd   1/1     Running   0          29s
api-65b8d4f68-zgqbq   1/1     Running   0          29s

$ kubectl get endpointslices -l kubernetes.io/service-name=api \
    -o jsonpath='{range .items[*].endpoints[*]}{.addresses[0]}{"  ready="}{.conditions.ready}{"\n"}{end}'
10.244.0.5  ready=true
10.244.0.6  ready=false
10.244.0.7  ready=true
```

O Pod continua `Running`, com `RESTARTS 0`, mas está marcado como `ready=false` e o Service parou de mandar tráfego para ele. É exatamente o que o GIF mostra. O motivo aparece nos eventos:

```console
$ kubectl describe $POD | grep Readiness
  Warning  Unhealthy  ...  Readiness probe failed: HTTP probe failed with statuscode: 404
```

Devolva o arquivo e o Pod volta a ficar pronto sozinho:

```bash
kubectl exec $POD -- mv /tmp/index.html /usr/share/nginx/html/
```

Agora veja um limit de memória em ação. O `tail /dev/zero` procura um fim de linha que nunca chega e vai guardando tudo na memória, contra um limite de 128 MiB:

```yaml
# memhog.yaml
apiVersion: v1
kind: Pod
metadata:
  name: memhog
spec:
  restartPolicy: Never
  containers:
    - name: tail
      image: busybox:1.36
      command: ["tail", "/dev/zero"]
      resources:
        limits:
          memory: 128Mi
```

```console
$ kubectl apply -f memhog.yaml
$ kubectl get pod memhog
NAME     READY   STATUS      RESTARTS   AGE
memhog   0/1     OOMKilled   0          7s

$ kubectl describe pod memhog | grep -A2 State:
    State:          Terminated
      Reason:       OOMKilled
      Exit Code:    137
```

O 137 é 128 + 9: o processo foi morto pelo sinal 9, o SIGKILL do OOM killer do kernel. Confie no `Reason`, não só no código de saída. Quando o processo que estoura é um filho, e não o principal do container, o `Reason` continua `OOMKilled`, mas o exit code é o que o processo principal decidir devolver. Com a ferramenta `stress`, por exemplo, que aloca memória num processo filho, o mesmo teste termina com `Exit Code: 1`.

Para limpar: `kind delete cluster --name lab`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `RESTARTS` subindo sem parar, logs normais | liveness agressiva demais ou boot lento sem startup probe | `kubectl describe pod`, eventos `Liveness probe failed` |
| todos os Pods reiniciam quando o banco oscila | liveness consultando dependência externa | revise o endpoint da liveness |
| Pod `Running` e `0/1` para sempre | readiness falhando | eventos `Readiness probe failed` no `describe` |
| `Last State: Terminated, Reason: OOMKilled` | limit de memória abaixo do uso real | `kubectl top pod` e métricas de memória |
| latência alta com CPU "sobrando" no nó | throttling por limit de CPU | métrica `container_cpu_cfs_throttled_periods_total` |
| Pod `Pending` com `Insufficient cpu` | requests maiores que o espaço livre nos nós | `kubectl describe pod` e `kubectl describe node` |

## Teste seu entendimento

<details>
<summary>A readiness de um Pod falhou. Ele é reiniciado?</summary>
<p>Não. Ele continua rodando, só fica marcado como não pronto e deixa de receber tráfego do Service. Quem reinicia é a liveness.</p>
</details>

<details>
<summary>O container passou do limit de CPU. O que acontece?</summary>
<p>Ele sofre throttling: o kernel limita o tempo de CPU dele e a aplicação fica mais lenta. Ninguém mata o container. Isso só acontece com memória (OOMKilled).</p>
</details>

<details>
<summary>Uma aplicação Java leva 90 s para subir e a liveness tem <code>failureThreshold: 3</code> e <code>periodSeconds: 10</code>. O que acontece e como corrigir?</summary>
<p>A liveness reprova a aplicação depois de uns 30 s e o container reinicia em loop antes de terminar o boot. A correção é uma startupProbe com folga, por exemplo <code>failureThreshold: 30</code> e <code>periodSeconds: 5</code>, que segura a liveness até o primeiro sucesso.</p>
</details>
