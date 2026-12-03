---
title: "Roteamento IP: estático, dinâmico e RIP"
description: "Como um roteador decide o próximo salto de cada pacote, e a diferença entre configurar rotas manualmente ou deixar os roteadores aprenderem sozinhos."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/subnetting-ipv4]
related: [redes/bgp-border-gateway-protocol, redes/mpls-multiprotocol-label-switching, redes/icmp-ping-e-traceroute]
fontes:
  - { titulo: "Cloudflare: O que é roteamento?", url: "https://www.cloudflare.com/pt-br/learning/network-layer/what-is-routing/" }
  - { titulo: "RFC 2453: RIP Version 2", url: "https://datatracker.ietf.org/doc/html/rfc2453" }
  - { titulo: "Daniil Baturin: iproute2 cheat sheet", url: "https://baturin.org/docs/iproute2/" }
---

![Terminal animado no roteador r1: ip route mostra as redes conectadas e a rota padrão; depois de adicionar 203.0.113.0/25 via 192.168.1.11, ip route get 203.0.113.10 escolhe a rota /25 e ip route get 203.0.113.200 cai na rota padrão](./img/roteamento-ip-route.gif)

## Em 30 segundos

- Cada roteador decide **só o próximo salto**, consultando a própria tabela. Ninguém conhece o caminho inteiro.
- Entre várias rotas que servem, vence a **mais específica** (longest prefix match). A rota padrão, `0.0.0.0/0`, é a menos específica de todas.
- Rotas podem ser **estáticas** (escritas à mão) ou **dinâmicas** (aprendidas por protocolos como OSPF e BGP). E toda rota de ida precisa de uma rota de volta.

## O que é roteamento

Processo de selecionar caminhos para encaminhar pacotes IP entre redes diferentes.

```
Switch (camada 2) → encaminha por MAC
Roteador (camada 3) → encaminha por IP de destino
```

## Tabela de roteamento

Cada entrada pode conter: rede/prefixo de destino, próximo salto, interface de saída, métrica e origem da rota.

| Destino | Próximo salto | Interface |
|---|---|---|
| 192.168.10.0/24 | diretamente conectada | — |
| 10.0.0.0/8 | via 172.16.1.1 | — |
| 0.0.0.0/0 | via 192.168.1.1 | — |

- **Gateway padrão**: usado quando o destino não pertence à rede local.
- **Rota default**: `0.0.0.0/0` (IPv4) ou `::/0` (IPv6), usada quando nenhuma rota mais específica corresponde ao destino.

## Longest Prefix Match

Entre rotas concorrentes para o mesmo destino, o roteador prefere a **mais específica** (maior comprimento de prefixo).

```
10.0.0.0/8   →  candidata
10.1.0.0/16  →  candidata
10.1.2.0/24  →  vencedora (mais específica, para destino 10.1.2.50)
```

> Entre prefixos concorrentes vale sempre o **longest prefix match**: a rota mais específica ganha, mesmo que uma rota mais genérica também sirva para o destino.

## Na prática: a tabela de um roteador Linux

Num laboratório com namespaces de rede do Linux, o roteador `r1` liga a LAN 192.168.1.0/24 ao link do provedor 198.51.100.0/30:

```console
# ip route
default via 198.51.100.1 dev wan0
192.168.1.0/24 dev lan0 proto kernel scope link src 192.168.1.1
198.51.100.0/30 dev wan0 proto kernel scope link src 198.51.100.2

# ip route get 203.0.113.10
203.0.113.10 via 198.51.100.1 dev wan0 src 198.51.100.2 uid 0
```

As rotas `proto kernel` aparecem sozinhas quando um endereço é configurado numa interface: são as redes diretamente conectadas. O `ip route get` responde qual rota o kernel usaria para um destino, sem mandar nada. Agora uma rota mais específica, para metade da rede 203.0.113.0/24, por outro caminho:

```console
# ip route add 203.0.113.0/25 via 192.168.1.11
# ip route get 203.0.113.10
203.0.113.10 via 192.168.1.11 dev lan0 src 192.168.1.1 uid 0
# ip route get 203.0.113.200
203.0.113.200 via 198.51.100.1 dev wan0 src 198.51.100.2 uid 0
```

O `.10` está dentro do /25 e seguiu a rota nova; o `.200` está fora e continuou na default. Esse é o mecanismo por trás de VPNs com split tunnel e de muitos "por que esse IP vai por outro caminho?". Removendo a rota padrão:

```console
# ip route del default
# ping -c1 203.0.113.10                  # do próprio r1
ping: connect: Network unreachable
$ ping -c1 203.0.113.10                  # do pc, atrás do r1
From 192.168.1.1 icmp_seq=1 Destination Net Unreachable
```

O próprio roteador recebe o erro na hora, do kernel. O cliente recebe um ICMP do roteador avisando que não há rota.

### A rota de volta

O roteador do provedor, `r2`, conhece só as redes conectadas a ele:

```console
# ip route                                # no r2
198.51.100.0/30 dev eth0 proto kernel scope link src 198.51.100.1
203.0.113.0/24 dev eth1 proto kernel scope link src 203.0.113.1
# ip route get 192.168.1.10
RTNETLINK answers: Network unreachable
```

Um pacote do `pc` (192.168.1.10) chegaria ao servidor, mas a resposta não teria como voltar. No laboratório, isso se resolve com NAT no `r1` (o `r2` passa a ver o 198.51.100.2, que ele conhece); entre redes internas, com uma rota estática de volta ou com um protocolo dinâmico que anuncie a LAN. Ida sem volta é a causa clássica de "o pacote chega e a resposta não".

## Rotas estáticas x roteamento dinâmico

- **Rota estática**: configurada manualmente pelo administrador. Vantagens: controle, baixo overhead, adequada a redes pequenas e rotas específicas. Desvantagens: pouca escalabilidade, manutenção manual, falhas podem exigir reconfiguração.
- **Roteamento dinâmico**: roteadores trocam informações entre si por protocolos, aprendendo rotas automaticamente e reagindo a mudanças. Custos: uso de CPU/memória, tráfego de controle, mais complexidade.

## IGP x EGP

- **IGP (Interior Gateway Protocol)**: usado dentro de um Sistema Autônomo: RIP, OSPF, IS-IS, EIGRP.
- **EGP (Exterior Gateway Protocol)**: usado entre Sistemas Autônomos. O principal exemplo é o BGP (assunto do próximo post).

## RIP (Routing Information Protocol)

IGP do tipo Distance Vector, usa como métrica o **número de saltos (hop count)**, com máximo utilizável de 15 saltos: 16 significa "inalcançável".

- **RIPv1**: histórico, classful, não transporta máscara/prefixo nas atualizações.
- **RIPv2**: classless, envia máscara, suporta VLSM/CIDR.
- **Split Horizon**: evita anunciar uma rota de volta pela mesma interface da qual ela foi aprendida. Em outras palavras: não conte ao vizinho aquilo que aprendeu dele.
- **Route Poisoning**: anuncia explicitamente uma rota inválida com métrica infinita (16).

O RIPv2 suporta VLSM e usa hop count como métrica. 15 saltos ainda é uma rota válida; 16 é que significa inalcançável. Na prática, o RIP sobrevive em redes pequenas e em laboratórios; dentro de empresas e provedores, o IGP costuma ser **OSPF** ou IS-IS, que conhecem a topologia inteira (link-state) e convergem em segundos, e entre redes o [[bgp-border-gateway-protocol|BGP]].

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Network unreachable` local | nenhuma rota casa, nem a default | `ip route get <destino>` |
| `Destination Net Unreachable` vindo de um roteador | aquele roteador não tem rota | o `From` da mensagem mostra qual |
| pacote chega ao destino e a resposta não volta | falta rota de volta, ou roteamento assimétrico com firewall stateful | `tcpdump` no destino: a resposta sai? para onde? |
| parte de uma rede vai por um caminho inesperado | rota mais específica (LPM) em algum lugar | `ip route get` para IPs dentro e fora da faixa |
| `Time to live exceeded` em sequência no traceroute | loop de roteamento | traceroute repetindo os mesmos dois saltos |

## Teste seu entendimento

<details>
<summary>Existem as rotas 10.0.0.0/8 e 10.1.2.0/24. Qual é usada para 10.1.2.50? E para 10.9.9.9?</summary>
<p>Para 10.1.2.50, a /24, porque é a mais específica que casa. Para 10.9.9.9, a /8, porque a /24 não casa.</p>
</details>

<details>
<summary>O ping de A para B chega a B, mas A não recebe resposta. O que verificar primeiro?</summary>
<p>A rota de volta: se B, ou algum roteador entre B e A, sabe chegar à rede de A. Roteamento é decidido em cada sentido de forma independente.</p>
</details>

<details>
<summary>Por que usar roteamento dinâmico, se rotas estáticas são mais simples?</summary>
<p>Porque com muitas redes e caminhos redundantes, manter rotas à mão não escala, e uma rota estática não reage a falhas. Protocolos dinâmicos aprendem as redes e trocam de caminho sozinhos quando um link cai.</p>
</details>
