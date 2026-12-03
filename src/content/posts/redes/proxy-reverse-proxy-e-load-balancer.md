---
title: "Proxy, Reverse Proxy e Load Balancer"
description: "Três intermediários de rede que parecem semelhantes, mas protegem lados opostos da conexão."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/http-x-https]
related: [cloud/alta-disponibilidade-e-escalabilidade, kubernetes/ingress-roteamento-http]
fontes:
  - { titulo: "Cloudflare: O que é um proxy reverso?", url: "https://www.cloudflare.com/pt-br/learning/cdn/glossary/reverse-proxy/" }
  - { titulo: "Cloudflare: O que é balanceamento de carga?", url: "https://www.cloudflare.com/pt-br/learning/performance/what-is-load-balancing/" }
  - { titulo: "nginx: ngx_http_upstream_module", url: "https://nginx.org/en/docs/http/ngx_http_upstream_module.html" }
---

![Terminal animado com um nginx balanceando dois backends: quatro requisições alternam entre app2 e app1; com o app2 parado, a primeira requisição leva 60 segundos e as seguintes vão direto para o app1; com proxy_connect_timeout de 2 segundos, a mesma queda custa 2 segundos](./img/proxy-lb-failover.gif)

## Em 30 segundos

- **Forward proxy** age em nome do **cliente**: quem está dentro sai para a internet através dele. **Reverse proxy** age em nome do **servidor**: quem está fora entra através dele.
- **Load balancer** é um reverse proxy (ou um equipamento de camada 4) que distribui requisições entre vários backends e tira de rotação os que falham.
- Como o balanceador detecta a falha define quanto o usuário sente: checagem **passiva** espera uma requisição real falhar; checagem **ativa** testa os backends sozinha.

## Forward proxy

```
Cliente → Forward proxy → Internet
```

O cliente sabe do proxy (configurado no navegador, em `HTTPS_PROXY` ou via WPAD) e o destino vê o proxy como origem. Usos: saída centralizada para a internet, filtro de conteúdo, auditoria, cache. Em ambientes corporativos, é comum que servidores e runners de CI só alcancem a internet por um proxy, o que explica muito `npm install` que falha sem motivo aparente.

## Reverse proxy

```
Internet → Reverse proxy → Servidor A, Servidor B, Servidor C
```

O cliente acha que fala com o serviço e não conhece os servidores internos. Usos: terminação TLS, roteamento por host e caminho, cache, compressão, WAF, rate limit. O nginx, o HAProxy, o Envoy e o [[ingress-roteamento-http|Ingress]] do Kubernetes cumprem esse papel.

Como o backend recebe a conexão do proxy, o IP do cliente real some. O proxy repassa a informação em cabeçalhos:

```nginx
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header Host              $host;
```

A aplicação só deve confiar nesses cabeçalhos quando vierem de um proxy conhecido; senão, qualquer cliente forja o próprio IP.

## Load balancer

| Algoritmo | Como escolhe | Bom para |
|---|---|---|
| Round robin | um de cada vez, em ordem | backends iguais, requisições parecidas |
| Weighted round robin | proporcional a pesos | máquinas de tamanhos diferentes, canary |
| Least connections | o com menos conexões abertas | requisições de duração variável |
| Hash (IP, cookie, chave) | sempre o mesmo para a mesma chave | sessão presa (sticky), cache por chave |

| | Camada 4 | Camada 7 |
|---|---|---|
| Decide por | IP e porta | host, caminho, cabeçalhos, cookies |
| Enxerga HTTP? | não | sim: pode reescrever, rotear e responder erros |
| TLS | repassa ou termina | normalmente termina |
| Exemplos | AWS NLB, LVS, Service do Kubernetes | AWS ALB, nginx, HAProxy, Envoy |

## Na prática: round robin e failover no nginx

Um nginx na frente de dois backends, cada um respondendo o próprio nome, num laboratório com Docker:

```nginx
upstream app {
  server app1:80 max_fails=1 fail_timeout=10s;
  server app2:80 max_fails=1 fail_timeout=10s;
}
server {
  listen 80;
  location / {
    proxy_pass http://app;
    proxy_next_upstream error timeout http_502;
  }
}
```

```console
$ for i in 1 2 3 4; do curl -s localhost:8088; done
resposta de app2
resposta de app1
resposta de app2
resposta de app1
```

Round robin, o padrão. Agora parando o `app2` e medindo cada requisição:

```console
$ docker stop app2
$ for i in 1 2 3 4; do curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' localhost:8088; done
200 60.053769s
200 0.001576s
200 0.002153s
200 0.002092s
```

Nenhum erro chegou ao cliente: o `proxy_next_upstream` fez o nginx repetir a requisição no `app1`. Mas a primeira levou 60 segundos, o `proxy_connect_timeout` padrão, porque o IP do container parado não responde nem recusa. Depois disso, o `max_fails=1` marcou o `app2` como fora por 10 segundos (`fail_timeout`). O access log mostra as duas tentativas na mesma linha:

```console
172.27.0.1 -> 172.27.0.3:80, 172.27.0.2:80 200
```

Com `proxy_connect_timeout 2s;`, a mesma queda:

```console
200 0.001966s
200 2.005085s
200 0.002254s
200 0.001949s
```

Essa é a checagem passiva. A versão open source do nginx não tem checagem ativa; HAProxy, Envoy, o NGINX Plus e os balanceadores de nuvem têm, e tiram o backend de rotação antes de um usuário real cair nele.

## Distinções que confundem

- **Proxy não é NAT**: o proxy termina a conexão do cliente e abre outra com o servidor; o [[nat-e-pat|NAT]] só reescreve endereços de pacotes de uma mesma conexão.
- **Reverse proxy nem sempre balanceia**: pode existir só para TLS, cache ou roteamento, com um backend só.
- **Sticky session** prende o cliente a um backend. Resolve aplicações com estado em memória, mas desequilibra a carga e perde a sessão quando aquele backend cai. Melhor tirar o estado da aplicação.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `502 Bad Gateway` | backend recusou a conexão ou fechou sem resposta | error log do proxy (`connect() failed`) |
| `504 Gateway Timeout` | backend não respondeu no tempo do proxy | `proxy_read_timeout` e o tempo da requisição no backend |
| requisição lenta por segundos depois de uma queda | timeout de conexão alto com checagem passiva | access log com dois upstreams na mesma linha |
| aplicação registra o IP do proxy como cliente | `X-Forwarded-For` ignorado | configuração de proxies confiáveis da aplicação |
| um backend recebe quase tudo | hash ou sticky session com poucos clientes (ou um NAT na frente deles) | distribuição por backend no log |

## Teste seu entendimento

<details>
<summary>Qual dos dois o cliente precisa configurar: forward proxy ou reverse proxy?</summary>
<p>O forward proxy, que age em nome do cliente. O reverse proxy fica na frente do serviço e é transparente: o cliente acessa o endereço público sem saber que existe um intermediário.</p>
</details>

<details>
<summary>No laboratório, nenhum erro chegou ao cliente quando o backend caiu. O que o usuário sentiu?</summary>
<p>Uma requisição de 60 segundos. O nginx só percebeu a falha ao tentar conectar e esperar o timeout, e então repetiu no outro backend. Timeout menor ou checagem ativa reduzem esse impacto.</p>
</details>

<details>
<summary>Quando usar um balanceador de camada 4 em vez de camada 7?</summary>
<p>Quando o protocolo não é HTTP (banco de dados, MQTT, gRPC sem inspeção), quando o TLS precisa chegar intacto ao backend ou quando o volume é tão alto que inspecionar cada requisição custa caro. Para rotear por caminho ou cabeçalho, só camada 7.</p>
</details>
