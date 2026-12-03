---
title: "Horizontal Pod Autoscaler (HPA)"
description: "Escalando réplicas automaticamente com base em CPU, memória ou métricas customizadas."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/deployments-e-replicasets, kubernetes/probes-e-resource-limits]
related: [cloud/alta-disponibilidade-e-escalabilidade, kubernetes/scheduling-affinity-taints-tolerations]
fontes:
  - { titulo: "Kubernetes: Horizontal Pod Autoscaling", url: "https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/" }
  - { titulo: "Kubernetes: HorizontalPodAutoscaler Walkthrough", url: "https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale-walkthrough/" }
  - { titulo: "KEDA: Kubernetes Event-driven Autoscaling", url: "https://keda.sh/" }
---

![Animação de métrica: o número 6 réplicas aparece como resultado de arredondar para cima 3 vezes 140% dividido por 70%; a barra de CPU média chega a 140% do request, passando da linha do alvo de 70%; embaixo, réplicas indo de 3 para 6, alvo de 70% e limites de 2 a 10](./img/hpa-calculo.gif)

## Em 30 segundos

- O **HPA** ajusta o número de réplicas de um Deployment comparando o uso atual com um alvo.
- A conta é uma proporção: `réplicas desejadas = ⌈réplicas atuais × uso atual ÷ alvo⌉`.
- Sem `requests` de CPU no container e sem o **metrics-server** no cluster, o HPA não tem o que medir.

## O que o HPA faz

O **HPA** ajusta o número de réplicas de um Deployment (ou StatefulSet) automaticamente, com base em métricas observadas. A mais comum é o uso de CPU.

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: app-hpa
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: app
  minReplicas: 2
  maxReplicas: 10
  metrics:
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: 70
```

Pré-requisitos: o **metrics-server** instalado no cluster e `resources.requests.cpu` definido no container. A utilização é calculada como **percentual do request**, não da CPU do nó. Um Pod com request de 200m usando 280m está a 140%.

## A conta, passo a passo

A cada 15 segundos, o controller do HPA faz:

```
réplicas desejadas = ⌈ réplicas atuais × (métrica atual ÷ alvo) ⌉
```

No exemplo do GIF: 3 réplicas com CPU média de 140%, alvo de 70%. `⌈3 × 140 ÷ 70⌉ = 6`. Se a CPU cair para 35%, a conta dá `⌈6 × 35 ÷ 70⌉ = 3`.

Alguns detalhes mudam o resultado na prática:

- Existe uma **tolerância** de 10%: se a razão entre atual e alvo ficar entre 0,9 e 1,1, nada muda. Isso evita ajustes por ruído.
- O resultado sempre respeita `minReplicas` e `maxReplicas`.
- Pods ainda iniciando ou sem métrica entram na conta de forma conservadora, para não escalar por causa de um pico de boot.

## Comportamento de scale up e scale down

```yaml
behavior:
  scaleDown:
    stabilizationWindowSeconds: 300
  scaleUp:
    stabilizationWindowSeconds: 0
    policies:
      - type: Percent
        value: 100
        periodSeconds: 15
```

A `stabilizationWindowSeconds` no scale down (padrão de 300 s) evita **flapping**: o HPA usa a maior recomendação dos últimos 5 minutos antes de reduzir. Sem essa janela, um pico breve pode subir e derrubar réplicas várias vezes em minutos. Subir rápido e descer devagar é a configuração mais comum.

## Métricas customizadas

Além de CPU e memória, dá para escalar por métricas da aplicação (requisições por segundo, tamanho de fila, latência) via **Prometheus Adapter**, ou por eventos externos com o **KEDA**:

```yaml
metrics:
  - type: Pods
    pods:
      metric:
        name: http_requests_per_second
      target:
        type: AverageValue
        averageValue: "100"
```

CPU nem sempre é a melhor métrica. Um worker que consome uma fila pode ficar com a CPU baixa enquanto a fila cresce; nesse caso, o tamanho da fila diz muito mais sobre a necessidade de réplicas. O KEDA também consegue escalar até **zero** réplicas quando não há trabalho, o que o HPA sozinho não faz.

O HPA escala a quantidade de Pods. Para ajustar requests e limits de um Pod, o recurso é o **VerticalPodAutoscaler (VPA)**. Não use os dois na mesma métrica de recurso, porque eles brigam entre si. E quando faltar nó para tantas réplicas, quem entra é o Cluster Autoscaler ou o Karpenter, que adicionam nós ao cluster.

## Na prática: HPA com carga de verdade

Precisa de [kind](https://kind.sigs.k8s.io/) e `kubectl`. Primeiro, o metrics-server; no kind ele precisa ignorar o certificado do kubelet:

```bash
kind create cluster --name lab
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml
kubectl -n kube-system patch deploy metrics-server --type=json \
  -p '[{"op":"add","path":"/spec/template/spec/containers/0/args/-","value":"--kubelet-insecure-tls"}]'
```

Uma aplicação que gasta CPU a cada requisição, com request de 200m:

```bash
kubectl create deployment php-apache --image=registry.k8s.io/hpa-example
kubectl set resources deploy/php-apache --requests=cpu=200m
kubectl expose deploy/php-apache --port=80
kubectl autoscale deploy/php-apache --cpu=50% --min=1 --max=10
```

Gere carga num terminal separado:

```bash
kubectl run carga --image=busybox:1.36 --restart=Never -- \
  /bin/sh -c "while sleep 0.01; do wget -q -O- http://php-apache; done"
```

E acompanhe o HPA a cada 30 segundos:

```console
$ kubectl get hpa php-apache -w
NAME         REFERENCE               TARGETS    MINPODS   MAXPODS   REPLICAS
php-apache   Deployment/php-apache   0%/50%     1         10        1
php-apache   Deployment/php-apache   299%/50%   1         10        1
php-apache   Deployment/php-apache   232%/50%   1         10        8
php-apache   Deployment/php-apache   46%/50%    1         10        10
```

Com uma réplica a 299%, a conta pediria 6. Mas as réplicas novas ainda sobem enquanto a carga continua alta, e o HPA chega a 10, o máximo configurado. A CPU média então estabiliza abaixo de 50%. Apague o Pod `carga` e observe: as réplicas só começam a cair depois dos 5 minutos da janela de estabilização.

Para limpar: `kind delete cluster --name lab`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `TARGETS` mostra `<unknown>/70%` | metrics-server ausente ou sem request de CPU no container | `kubectl top pods` e `kubectl describe hpa` |
| réplicas sobem e descem sem parar | janela de estabilização curta ou alvo muito perto do uso normal | `kubectl describe hpa`, eventos `SuccessfulRescale` |
| HPA no máximo e latência ainda alta | gargalo fora da CPU (banco, fila, lock) | métricas da dependência; troque a métrica do HPA |
| réplicas novas ficam `Pending` | falta nó no cluster | `FailedScheduling`; configure o Cluster Autoscaler |
| HPA e deploy brigam pelo `replicas` | o manifesto aplicado pelo pipeline fixa `replicas` | remova `replicas` do manifesto quando houver HPA |

## Teste seu entendimento

<details>
<summary>4 réplicas, CPU média de 90%, alvo de 60%. Quantas réplicas o HPA pede?</summary>
<p>Seis: <code>⌈4 × 90 ÷ 60⌉ = ⌈6⌉ = 6</code>.</p>
</details>

<details>
<summary>O container não tem <code>requests.cpu</code>. O que o HPA de CPU mostra?</summary>
<p><code>&lt;unknown&gt;</code>. A utilização é um percentual do request; sem request, não existe base para a conta.</p>
</details>

<details>
<summary>Por que o scale down é mais lento que o scale up por padrão?</summary>
<p>Reduzir cedo demais e precisar subir de novo custa latência para o usuário. Esperar alguns minutos antes de reduzir custa só um pouco de capacidade ociosa.</p>
</details>
