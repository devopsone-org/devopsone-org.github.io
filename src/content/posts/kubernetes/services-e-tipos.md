---
title: "Services: expondo Pods na rede"
description: "Os tipos de Service (ClusterIP, NodePort e LoadBalancer) e como o Kubernetes roteia tráfego para Pods que mudam de IP."
date: 2026-09-27
updatedDate: 2026-12-01
prerequisites: [kubernetes/introducao-a-pods]
related: [kubernetes/ingress-roteamento-http, kubernetes/probes-e-resource-limits, redes/proxy-reverse-proxy-e-load-balancer]
fontes:
  - { titulo: "Kubernetes: Service", url: "https://kubernetes.io/pt-br/docs/concepts/services-networking/service/" }
  - { titulo: "Sandeep Dinesh (Medium): Kubernetes NodePort vs LoadBalancer vs Ingress? When should I use what?", url: "https://medium.com/google-cloud/kubernetes-nodeport-vs-loadbalancer-vs-ingress-when-should-i-use-what-922f010849e0" }
  - { titulo: "Kubernetes: DNS for Services and Pods", url: "https://kubernetes.io/docs/concepts/services-networking/dns-pod-service/" }
---

![Diagrama animado: o cliente chega ao LoadBalancer, que encaminha ao NodePort e depois ao ClusterIP, que distribui o tráfego entre três Pods](./img/services-tipos.gif)

## Em 30 segundos

- Pods ganham um IP novo a cada recriação. O **Service** oferece um nome e um IP fixos e distribui o tráfego entre os Pods escolhidos pelo `selector`.
- Os tipos se empilham: um LoadBalancer cria um NodePort, que por sua vez cria um ClusterIP.
- Quando um Service não responde, olhe os **Endpoints** primeiro. Na maioria das vezes o problema está no `selector` ou na `targetPort`.

## O problema que o Service resolve

Um Deployment com três réplicas não tem três endereços estáveis. A cada rollout, falha de nó ou ajuste de escala, Pods morrem e nascem com outros IPs. Se o frontend apontasse direto para o IP de um Pod da API, quebraria no primeiro deploy.

O Service resolve isso com uma indireção: ele não aponta para Pods específicos, e sim para um **conjunto de labels**. Qualquer Pod pronto que case com o `selector` passa a receber tráfego, e quem sai do conjunto deixa de receber.

```yaml
apiVersion: v1
kind: Service
metadata:
  name: nginx-service
spec:
  selector:
    app: nginx
  ports:
    - port: 80
      targetPort: 80
  type: ClusterIP
```

## Como funciona por dentro

Três peças trabalham juntas:

1. **EndpointSlice**: um controller observa os Pods que casam com o `selector` e mantém a lista dos IPs deles, cada um com a condição `ready`. Pod que falha na readiness probe continua na lista, mas marcado como `ready: false`, e deixa de receber tráfego. Por isso [[probes-e-resource-limits|probes bem configuradas]] fazem diferença aqui.
2. **kube-proxy**: roda em cada nó, observa Services e EndpointSlices e escreve regras de iptables, IPVS ou nftables que fazem DNAT do IP do Service para o IP de um dos Pods. Alguns CNIs, como o Cilium, substituem o kube-proxy por eBPF.
3. **CoreDNS**: cria o registro `nginx-service.default.svc.cluster.local`. No mesmo namespace basta usar `nginx-service`; de outro namespace, `nginx-service.default`.

Um detalhe que confunde muita gente: o ClusterIP é **virtual**. No modo iptables, que é o padrão, ele não existe em nenhuma interface de rede, só nas regras do kube-proxy, que tratam as portas declaradas no Service. Por isso `ping` no ClusterIP não responde mesmo com tudo funcionando. Teste com `curl` ou `wget`. No modo IPVS o IP fica numa interface dummy (`kube-ipvs0`) e o ping responde, o que também não prova que o Service está funcionando.

As três portas também costumam causar confusão:

| Campo | O que é | Exemplo |
|---|---|---|
| `port` | Porta do Service, usada por quem chama | `80` |
| `targetPort` | Porta em que o container escuta | `8080` |
| `nodePort` | Porta aberta em todos os nós (só NodePort e LoadBalancer) | `30080` |

## Os tipos, um sobre o outro

O diagrama do topo mostra a ideia principal: cada tipo reaproveita o anterior.

- **ClusterIP** (padrão): IP virtual acessível só dentro do cluster. É o que a maioria dos serviços internos usa.
- **NodePort**: tudo o que o ClusterIP faz, mais uma porta entre 30000 e 32767 aberta em **todos** os nós, inclusive nos que não rodam nenhum Pod do Service. Útil em laboratório e atrás de um balanceador externo que você mesmo gerencia.
- **LoadBalancer**: tudo o que o NodePort faz, mais um pedido ao cloud provider para criar um balanceador externo que aponta para os NodePorts. Em ambiente on-premises, quem atende esse pedido é algo como o MetalLB.
- **ExternalName**: não faz proxy. Só devolve um CNAME no DNS, útil para dar um nome interno a um banco gerenciado, por exemplo.
- **Headless** (`clusterIP: None`): sem IP virtual. O DNS devolve os IPs dos próprios Pods, o que é usado com [[statefulset-daemonset-job-cronjob|StatefulSets]] para cada réplica ter um nome próprio.

| Tipo | Acessível de | Quando usar |
|---|---|---|
| ClusterIP | dentro do cluster | comunicação entre serviços |
| NodePort | IP de qualquer nó | laboratório, LB externo próprio |
| LoadBalancer | IP público ou da rede | expor um serviço em nuvem |
| ExternalName | DNS interno | apelido para serviço externo |

Expor vários serviços HTTP com um LoadBalancer para cada um sai caro. Nesse caso o caminho é um [[ingress-roteamento-http|Ingress]] na frente de Services ClusterIP.

## Na prática: laboratório com kind

Tudo abaixo roda localmente com [kind](https://kind.sigs.k8s.io/) e `kubectl`. Os IPs e nomes da sua saída vão ser diferentes.

```bash
kind create cluster --name lab
kubectl create deployment web --image=nginx:1.27 --replicas=3
kubectl expose deployment web --port=80 --target-port=80
```

O `expose` criou um Service ClusterIP com o `selector` `app=web`:

```console
$ kubectl get svc web
NAME   TYPE        CLUSTER-IP     EXTERNAL-IP   PORT(S)   AGE
web    ClusterIP   10.96.25.94    <none>        80/TCP    14s

$ kubectl get endpointslices -l kubernetes.io/service-name=web
NAME        ADDRESSTYPE   PORTS   ENDPOINTS                          AGE
web-ps85n   IPv4          80      10.244.0.6,10.244.0.7,10.244.0.3   14s
```

Teste de dentro do cluster, pelo nome DNS:

```bash
kubectl run tmp --rm -it --image=busybox:1.36 --restart=Never -- wget -qO- web
```

Agora apague um Pod e veja a lista de Endpoints mudar sozinha, sem que o nome ou o IP do Service mudem:

```bash
kubectl delete $(kubectl get pod -l app=web -o name | head -1) --wait=false
kubectl get endpointslices -l kubernetes.io/service-name=web -w
```

Por fim, troque o tipo para NodePort e repare na porta alocada:

```console
$ kubectl patch svc web -p '{"spec":{"type":"NodePort"}}'
$ kubectl get svc web
NAME   TYPE       CLUSTER-IP     EXTERNAL-IP   PORT(S)        AGE
web    NodePort   10.96.25.94    <none>        80:31371/TCP   38s
```

O ClusterIP continuou o mesmo: o NodePort só acrescentou a porta `31371` nos nós. Para limpar: `kind delete cluster --name lab`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| EndpointSlice sem nenhum IP | `selector` não casa com os labels dos Pods | `kubectl get pods --show-labels` |
| Pods listados, mas sem tráfego | Pods com `ready: false` | `kubectl describe svc` mostra só os prontos em `Endpoints` |
| `connection refused` | `targetPort` diferente da porta do container | compare com `containerPort` e com `ss -ltn` no Pod |
| `EXTERNAL-IP <pending>` para sempre | ninguém atende o pedido de LoadBalancer | em kind ou bare metal, use MetalLB ou cloud-provider-kind |
| nome não resolve de outro namespace | faltou o namespace no nome | use `servico.namespace` |
| `ping` no ClusterIP falha | esperado no modo iptables, o IP é virtual | teste com `curl` na porta do Service |

## Teste seu entendimento

<details>
<summary>O <code>kubectl describe svc</code> mostra <code>Endpoints: &lt;none&gt;</code>. Quais são as duas causas mais comuns?</summary>
<p>O <code>selector</code> não casa com os labels dos Pods, ou os Pods existem mas não passaram na readiness probe e por isso não estão <em>Ready</em>.</p>
</details>

<details>
<summary>Você criou um Service do tipo LoadBalancer. Ele também tem ClusterIP e NodePort?</summary>
<p>Sim. O LoadBalancer reaproveita os tipos anteriores: o Kubernetes aloca um ClusterIP e uma porta NodePort, e o balanceador externo encaminha para essa porta nos nós.</p>
</details>

<details>
<summary>Um Pod no namespace <code>front</code> precisa chamar o Service <code>api</code> do namespace <code>back</code>. Qual nome usar?</summary>
<p><code>api.back</code> já resolve. O nome completo é <code>api.back.svc.cluster.local</code>. Só <code>api</code> procuraria o Service dentro do próprio namespace <code>front</code>.</p>
</details>
