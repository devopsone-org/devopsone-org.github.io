---
title: "Subnetting IPv4: dividindo redes com máscaras"
description: "Como quebrar uma rede grande em sub-redes menores, e o cálculo que todo mundo de infraestrutura acaba fazendo."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ipv4-enderecamento-essencial]
related: [redes/roteamento-ip-estatico-e-dinamico, redes/access-control-lists-acl, redes/vlans-e-trunks]
fontes:
  - { titulo: "DigitalOcean: Understanding IP Addresses, Subnets, and CIDR Notation", url: "https://www.digitalocean.com/community/tutorials/understanding-ip-addresses-subnets-and-cidr-notation-for-networking" }
  - { titulo: "Cloudflare: O que é uma sub-rede?", url: "https://www.cloudflare.com/pt-br/learning/network-layer/what-is-a-subnet/" }
  - { titulo: "RFC 3021: Using 31-Bit Prefixes on IPv4 Point-to-Point Links", url: "https://datatracker.ietf.org/doc/html/rfc3021" }
---

![Animação em binário do endereço 192.168.10.70/26: os 32 bits do IP e da máscara aparecem lado a lado, os 26 primeiros marcados como rede e os 6 últimos como host; o AND bit a bit entre os dois resulta no endereço de rede 192.168.10.64](./img/subnet-26-bits.gif)

## Em 30 segundos

- O prefixo `/n` diz quantos dos 32 bits do endereço são **rede**. O que sobra é **host**.
- O endereço de rede sai de um **AND bit a bit** entre o IP e a máscara. Todo o resto do cálculo (broadcast, primeiro e último host) deriva dele.
- `/26` não quer dizer 26 hosts: são 6 bits de host, 64 endereços, 62 utilizáveis.

## O que é subnetting

É a divisão lógica de uma rede IP em redes menores, para organizar o endereçamento, separar segmentos, reduzir domínios de broadcast e apoiar segurança e roteamento. Na nuvem, é o mesmo cálculo que define as subnets de uma VPC e o bloco de IPs dos Pods num cluster Kubernetes.

## Por que a conta é em binário

Um endereço IPv4 tem 32 bits, escritos em quatro octetos decimais para facilitar a leitura. A máscara também tem 32 bits: uma sequência de 1 (a parte de rede) seguida de 0 (a parte de host).

```
IP        192.168.10.70     11000000.10101000.00001010.01000110
Máscara   255.255.255.192   11111111.11111111.11111111.11000000
                                                         ^^ ^^^^^^
                                                   rede ─┘   └─ host
AND       192.168.10.64     11000000.10101000.00001010.01000000
```

O AND mantém os bits do IP onde a máscara tem 1 e zera onde tem 0. O resultado é o endereço de rede. É exatamente essa conta que o sistema operacional faz para decidir se um destino está na rede local (entrega direto, via ARP) ou fora dela (manda para o gateway).

Os outros endereços saem dos bits de host:

| Bits de host | Endereço | Valor |
|---|---|---|
| todos 0 | rede | 192.168.10.64 |
| todos 0, último 1 | primeiro host | 192.168.10.65 |
| todos 1, último 0 | último host | 192.168.10.126 |
| todos 1 | broadcast | 192.168.10.127 |

## Prefixo CIDR e máscara

| Prefixo | Máscara | Endereços | Hosts utilizáveis |
|---|---|---|---|
| /24 | 255.255.255.0 | 256 | 254 |
| /25 | 255.255.255.128 | 128 | 126 |
| /26 | 255.255.255.192 | 64 | 62 |
| /27 | 255.255.255.224 | 32 | 30 |
| /28 | 255.255.255.240 | 16 | 14 |
| /29 | 255.255.255.248 | 8 | 6 |
| /30 | 255.255.255.252 | 4 | 2 |

Fórmula geral: endereços = `2^(32 − prefixo)`; hosts utilizáveis = endereços − 2 (rede e broadcast). As exceções são o `/31`, usado em enlaces ponto a ponto com os dois endereços utilizáveis (RFC 3021), e o `/32`, que identifica um único host.

## O atalho do salto

Na conta de cabeça, o binário pode ser pulado com o salto:

```
256 − valor da máscara no octeto que não é 255 = tamanho do bloco
```

Máscara `.192` → `256 − 192 = 64`. As sub-redes no último octeto começam em `0, 64, 128, 192`. O IP `.70` cai no bloco que começa em `64`: rede `.64`, broadcast `.127` (o início do próximo bloco menos 1).

## VLSM (Variable Length Subnet Mask)

Em vez de cortar tudo em blocos iguais, cada sub-rede ganha o tamanho de que precisa. Aloque das maiores para as menores, para que os blocos fiquem alinhados:

| Necessidade | Sub-rede | Hosts utilizáveis |
|---|---|---|
| 100 hosts | 192.168.10.0/25 | 126 |
| 50 hosts | 192.168.10.128/26 | 62 |
| 20 hosts | 192.168.10.192/27 | 30 |
| enlace ponto a ponto | 192.168.10.224/30 | 2 |

Sobra `192.168.10.228` até `.255` para crescer. Com blocos fixos de `/25`, a mesma rede comportaria só duas sub-redes.

## Na prática: conferindo com Python

O módulo `ipaddress`, da biblioteca padrão do Python, faz a conta e serve para conferir planilhas ou validar entradas num script de automação:

```console
$ python3
>>> import ipaddress
>>> rede = ipaddress.ip_interface("192.168.10.70/26").network
>>> rede, rede.netmask, rede.broadcast_address
(IPv4Network('192.168.10.64/26'), IPv4Address('255.255.255.192'), IPv4Address('192.168.10.127'))
>>> rede.num_addresses, len(list(rede.hosts()))
(64, 62)
>>> [str(s) for s in ipaddress.ip_network("192.168.10.0/24").subnets(new_prefix=26)]
['192.168.10.0/26', '192.168.10.64/26', '192.168.10.128/26', '192.168.10.192/26']
>>> ipaddress.ip_address("192.168.10.130") in rede
False
```

O último teste é o mesmo que o sistema operacional faz: `.130` está fora de `192.168.10.64/26`, então um host nessa rede mandaria o pacote para o gateway, não direto.

Num pipeline de IaC, a mesma conta evita sobreposição de subnets. No Terraform, a função `cidrsubnet("10.0.0.0/16", 8, 1)` devolve `10.0.1.0/24` sem ninguém calcular nada à mão.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| dois hosts na "mesma rede" não se falam direto | máscaras diferentes: um acha que o outro está fora | compare `ip -4 addr` dos dois |
| host novo sem rede depois de crescer o setor | bloco cheio: hosts utilizáveis esgotados | conte os IPs em uso contra `2^n − 2` |
| VPC não aceita a nova subnet | sobreposição com um bloco existente | liste os CIDRs e confira com `ipaddress` |
| peering ou VPN entre redes não funciona | as duas pontas usam o mesmo bloco privado | planeje faixas distintas por ambiente |
| cluster Kubernetes sem IPs para Pods | CIDR de Pods pequeno demais para os nós | `kubectl get nodes -o jsonpath='{..podCIDR}'` |

> `/26` não quer dizer 26 hosts. O 26 é a quantidade de **bits de prefixo**. Uma rede `/26` tem 64 endereços, sendo 62 utilizáveis. É a confusão mais comum de subnetting.

## Teste seu entendimento

<details>
<summary>Qual é a rede e o broadcast de <code>10.20.30.200/27</code>?</summary>
<p>O <code>/27</code> tem máscara <code>.224</code>, bloco de 32. Os blocos começam em 0, 32, 64... 192, 224. O <code>.200</code> cai no bloco do 192: rede <code>10.20.30.192</code>, broadcast <code>10.20.30.223</code>.</p>
</details>

<details>
<summary>Uma sub-rede precisa de 60 hosts. Qual o menor prefixo que atende?</summary>
<p>O <code>/26</code>: 6 bits de host dão 64 endereços e 62 utilizáveis. O <code>/27</code> teria só 30.</p>
</details>

<details>
<summary>Por que, no VLSM, alocar primeiro as sub-redes maiores?</summary>
<p>Porque cada bloco precisa começar num múltiplo do próprio tamanho. Começando pelas menores, sobram buracos desalinhados em que um bloco grande não cabe, mesmo havendo endereços livres em quantidade suficiente.</p>
</details>
