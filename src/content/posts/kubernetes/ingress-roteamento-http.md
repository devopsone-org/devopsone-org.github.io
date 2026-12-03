---
title: "Ingress: roteamento HTTP para o cluster"
description: "Como expor múltiplos serviços HTTP/HTTPS através de um único ponto de entrada."
date: 2026-09-27
updatedDate: 2026-12-01
prerequisites: [kubernetes/services-e-tipos]
related: [redes/http-x-https, redes/proxy-reverse-proxy-e-load-balancer]
fontes:
  - { titulo: "Kubernetes: Ingress", url: "https://kubernetes.io/pt-br/docs/concepts/services-networking/ingress/" }
  - { titulo: "Kubernetes Gateway API", url: "https://gateway-api.sigs.k8s.io/" }
  - { titulo: "Sandeep Dinesh (Medium): Kubernetes NodePort vs LoadBalancer vs Ingress? When should I use what?", url: "https://medium.com/google-cloud/kubernetes-nodeport-vs-loadbalancer-vs-ingress-when-should-i-use-what-922f010849e0" }
---

![Diagrama animado: o cliente chega por HTTPS a um único LoadBalancer, que entrega ao Ingress; o Ingress manda o path / para o Service web e /api para o Service api, cada um com seus Pods](./img/ingress-roteamento.gif)

## Em 30 segundos

- Um Service `LoadBalancer` por aplicação sai caro. O **Ingress** coloca várias aplicações HTTP atrás de um único IP, roteando por host e path.
- O recurso Ingress é só a regra. Quem roteia de verdade é o **Ingress Controller**, e sem ele nada acontece.
- A API Ingress está congelada. Para projetos novos, vale olhar a **Gateway API**, que é a evolução dela.

## Por que Ingress e não só LoadBalancer?

Um Service `LoadBalancer` provisiona um balanceador por serviço, o que é caro e limitado à camada de transporte (L4): ele enxerga IP e porta, mas não o host nem o path da requisição. O **Ingress** opera em L7 (HTTP/HTTPS) e permite rotear várias aplicações por host ou path através de um único IP externo.

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: app
spec:
  ingressClassName: traefik
  rules:
    - host: app.exemplo.com
      http:
        paths:
          - path: /api
            pathType: Prefix
            backend:
              service:
                name: api
                port:
                  number: 80
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web
                port:
                  number: 80
```

O `pathType` importa: `Prefix` casa `/api`, `/api/` e `/api/users`, mas não `/apix`. `Exact` casa só o caminho exato. Quando dois paths casam, vence o mais longo, então a ordem das regras no YAML não decide nada.

## Ingress Controller

O recurso Ingress é só uma descrição de regras. Quem de fato roteia o tráfego é o **Ingress Controller**: Traefik, HAProxy, Contour, Kong ou o balanceador do cloud provider (AWS Load Balancer Controller, GKE Ingress). O controller observa os objetos Ingress e reconfigura o proxy dele sozinho.

O `ingressClassName` diz qual controller deve atender aquele Ingress, o que permite ter mais de um no mesmo cluster (um interno e um público, por exemplo).

```bash
kubectl get ingressclass
```

Um aviso sobre o controller mais popular dos últimos anos: o projeto **ingress-nginx** da comunidade Kubernetes foi aposentado em março de 2026 e não recebe mais correções, nem de segurança. Quem ainda usa deve planejar a migração para outro controller ou para a Gateway API.

## TLS

```yaml
spec:
  tls:
    - hosts:
        - app.exemplo.com
      secretName: app-tls
```

O certificado fica num Secret do tipo `kubernetes.io/tls`, e o TLS termina no controller: dali até os Pods o tráfego costuma seguir em HTTP dentro do cluster. Em produção, o comum é automatizar a emissão com **cert-manager**, que integra com Let's Encrypt e renova os certificados sozinho.

## Gateway API, o próximo passo

O Ingress ficou simples demais para muita coisa: cabeçalhos, pesos para canary, TCP/UDP e redirecionamentos viraram `annotations` específicas de cada controller, que não funcionam em outro. A **Gateway API** resolve isso com recursos separados por papel:

- `GatewayClass`: qual implementação usar (definido por quem opera a plataforma).
- `Gateway`: o ponto de entrada, com portas e certificados (time de plataforma).
- `HTTPRoute`: as regras de cada aplicação (time da aplicação).

A API Ingress continua suportada, mas está congelada: não recebe recursos novos. Para um cluster novo, vale começar pela Gateway API.

## Na prática: laboratório com kind e Traefik

Precisa de [kind](https://kind.sigs.k8s.io/), `kubectl` e `helm`. Os nomes dos Pods na sua saída vão ser diferentes.

```bash
kind create cluster --name lab
helm install traefik oci://ghcr.io/traefik/helm/traefik -n traefik --create-namespace --wait

# duas aplicações que respondem com o nome do Pod
kubectl create deployment web --image=traefik/whoami:v1.10
kubectl create deployment api --image=traefik/whoami:v1.10
kubectl expose deployment web --port=80
kubectl expose deployment api --port=80
```

Salve o YAML do início do post como `ingress.yaml` e aplique:

```bash
kubectl apply -f ingress.yaml
kubectl -n traefik port-forward svc/traefik 8080:80
```

Em outro terminal, mande requisições com o cabeçalho `Host` (em produção, quem preenche isso é o DNS):

```console
$ curl -s -H 'Host: app.exemplo.com' localhost:8080/ | grep Hostname
Hostname: web-684fc98c48-p8g92

$ curl -s -H 'Host: app.exemplo.com' localhost:8080/api/users | grep Hostname
Hostname: api-8886bb6c6-rrmjh

$ curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: outro.com' localhost:8080/
404
```

Mesmo IP e mesma porta, três destinos diferentes: o controller decidiu pelo host e pelo path. Repare também que o Service do Traefik é do tipo `LoadBalancer` e fica com `EXTERNAL-IP <pending>` no kind, porque não há cloud provider. Por isso o laboratório usa `port-forward`.

Para limpar: `kind delete cluster --name lab`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| Ingress criado e nada responde | nenhum controller instalado ou `ingressClassName` errado | `kubectl get ingressclass` e `kubectl describe ingress` |
| 404 do próprio controller | host da requisição não casa com nenhuma regra | teste com `curl -H 'Host: ...'` |
| 503 ou "no available server" | o Service do backend não tem Pods prontos | `kubectl describe svc` e veja `Endpoints` |
| path cai na aplicação errada | `pathType` ou prefixo mais longo em outra regra | `kubectl get ingress -o yaml` |
| certificado padrão do controller no navegador | Secret TLS ausente, em outro namespace ou com host diferente | `kubectl get secret app-tls` no namespace do Ingress |
| `annotation` que funcionava parou de funcionar | trocou de controller; annotations não são portáveis | documentação do controller novo |

## Teste seu entendimento

<details>
<summary>Você aplicou um Ingress válido num cluster recém-criado e nada responde. Por quê?</summary>
<p>Provavelmente não existe Ingress Controller instalado. O objeto Ingress é só a regra; sem um controller observando, ninguém configura o proxy.</p>
</details>

<details>
<summary>Há duas regras: <code>/</code> para <code>web</code> e <code>/api</code> para <code>api</code>. Para onde vai <code>/api/users</code>?</summary>
<p>Para <code>api</code>. Com <code>pathType: Prefix</code>, vence o prefixo mais longo que casar, independentemente da ordem no YAML.</p>
</details>

<details>
<summary>Por que um LoadBalancer por aplicação não resolve roteamento por path?</summary>
<p>O Service LoadBalancer trabalha em L4: enxerga IP e porta, não o conteúdo HTTP. Rotear por host ou path exige um proxy L7, que é o papel do Ingress Controller.</p>
</details>
