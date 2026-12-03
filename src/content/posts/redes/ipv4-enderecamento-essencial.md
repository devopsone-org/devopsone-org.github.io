---
title: "IPv4: endereçamento essencial"
description: "Como funciona o endereçamento IPv4: estrutura do endereço, máscara, endereços privados e CIDR."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos]
related: [redes/subnetting-ipv4, redes/nat-e-pat]
fontes:
  - { titulo: "DigitalOcean: Understanding IP Addresses, Subnets, and CIDR Notation", url: "https://www.digitalocean.com/community/tutorials/understanding-ip-addresses-subnets-and-cidr-notation-for-networking" }
  - { titulo: "RFC 1918: Address Allocation for Private Internets", url: "https://datatracker.ietf.org/doc/html/rfc1918" }
  - { titulo: "RFC 5737: IPv4 Address Blocks Reserved for Documentation", url: "https://datatracker.ietf.org/doc/html/rfc5737" }
---

![Animação em binário: o IP 172.20.1.5 passa por um AND com a máscara /12, 255.240.0.0; os 12 primeiros bits ficam fixos e o resultado é a rede 172.16.0.0, a faixa privada 172.16.0.0/12; 172.32.0.1 daria 172.32.0.0, fora dela](./img/ipv4-privado-bits.gif)

## Em 30 segundos

- Um IPv4 tem **32 bits**. A **máscara** (ou o prefixo CIDR, como `/24`) diz quantos desses bits identificam a rede; o resto identifica o host.
- Saber se um endereço pertence a uma faixa é uma conta de **AND** bit a bit entre o IP e a máscara, como no GIF.
- Três faixas são privadas (RFC 1918) e várias outras são reservadas. "Não é público" não quer dizer "é RFC 1918", e essa diferença aparece em regras de firewall e validações de código.

## Estrutura do endereço

IPv4 usa endereços de **32 bits**, escritos como quatro octetos decimais (0-255) separados por ponto.

```
192   .   168   .   10   .   25
1º octeto  2º octeto  3º octeto  4º octeto

Forma binária: 11000000.10101000.00001010.00011001
```

Total teórico de endereços: 2³² = 4.294.967.296. Não foi suficiente para o crescimento da internet, o que motivou o desenvolvimento do IPv6 (visto em outro post).

## Rede, host e broadcast

Em uma rede `192.168.10.0/24`:

- **Endereço de rede**: `192.168.10.0` (todos os bits de host em zero).
- **Endereço de broadcast**: `192.168.10.255` (todos os bits de host em um).
- **Hosts utilizáveis**: geralmente rede e broadcast não são atribuídos a dispositivos (exceção: redes ponto a ponto `/31`).

## Endereços privados (RFC 1918)

```
10.0.0.0/8
172.16.0.0/12
192.168.0.0/16
```

Não são roteados diretamente na internet pública. Precisam de NAT para acessar redes externas.

> `172.0.0.0/8` inteiro **não é** privado. Só `172.16.0.0` até `172.31.255.255` (`172.16.0.0/12`).

## Faixas especiais

- **0.0.0.0**: "endereço não especificado", usado pelo host na inicialização (ex: requisição DHCP).
- **255.255.255.255**: broadcast limitado, enviado a todos os hosts na rede local.
- **127.0.0.0/8**: loopback, referência ao próprio host (`127.0.0.1` é o exemplo típico).
- **169.254.0.0/16**: link-local/APIPA, usado quando não há servidor DHCP disponível.

## Classes A/B/C: histórico

As classes A (`/8`), B (`/16`) e C (`/24`) definiam tamanhos fixos de rede. Hoje o roteamento usa **CIDR** (Classless Inter-Domain Routing), sem essa rigidez. Classes são conceito histórico, não a forma como redes modernas realmente são definidas.

`/24` corresponde à máscara `255.255.255.0`, a conversão entre CIDR e máscara decimal que mais aparece no dia a dia. Para dividir redes em pedaços menores, veja [[subnetting-ipv4|subnetting]].

## Na prática: classificando endereços em Python

O módulo `ipaddress` da biblioteca padrão faz as contas do GIF e é útil em scripts de inventário, validação de configuração e regras de firewall geradas por código:

```python
import ipaddress as ip

for a in ["10.20.30.40", "172.20.1.5", "172.32.0.1", "192.168.1.10",
          "100.64.0.1", "169.254.10.20", "203.0.113.10", "8.8.8.8"]:
    x = ip.ip_address(a)
    print(f"{a:15s} private={x.is_private!s:5s} global={x.is_global!s:5s}")
```

```console
$ python3 classifica.py
10.20.30.40     private=True  global=False
172.20.1.5      private=True  global=False
172.32.0.1      private=False global=True
192.168.1.10    private=True  global=False
100.64.0.1      private=False global=False
169.254.10.20   private=True  global=False
203.0.113.10    private=True  global=False
8.8.8.8         private=False global=True
```

Três detalhes nessa saída:

- `172.32.0.1` é **público**: está fora do `172.16.0.0/12`.
- `100.64.0.1` não é privado nem global: é o espaço do **CGNAT** (`100.64.0.0/10`), que provedores usam para colocar clientes atrás de NAT. Se o "IP público" do seu roteador começa com 100.64 a 100.127, você está atrás de um NAT do provedor.
- `is_private` do Python inclui link-local e as faixas de documentação, como `203.0.113.0/24`. Para testar **só** a RFC 1918, compare com as três redes explicitamente.

E a rede de um endereço, com primeiro e último host:

```python
>>> n = ip.ip_network("192.168.10.0/26")
>>> n.netmask, n.num_addresses, n.broadcast_address
(IPv4Address('255.255.255.192'), 64, IPv4Address('192.168.10.63'))
>>> list(ip.ip_network("192.168.10.0/24").subnets(new_prefix=26))
[IPv4Network('192.168.10.0/26'), IPv4Network('192.168.10.64/26'), IPv4Network('192.168.10.128/26'), IPv4Network('192.168.10.192/26')]
```

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| host recebe `169.254.x.x` | DHCP não respondeu | log do cliente DHCP; o servidor está na mesma rede ou há relay? |
| dois hosts "na mesma rede" não se falam | máscaras diferentes nos dois | `ip -br addr` nos dois lados |
| VPN ou peering não funciona | faixas privadas sobrepostas nas duas redes | compare os prefixos antes de conectar |
| port forwarding de casa não funciona | IP do roteador em `100.64.0.0/10` (CGNAT) | compare o IP da WAN com o de um site de "qual é meu IP" |
| validação aceita IP "privado" que não é RFC 1918 | `is_private` inclui outras faixas reservadas | teste contra as três redes da RFC 1918 |

## Teste seu entendimento

<details>
<summary><code>172.31.255.10</code> é privado? E <code>172.32.0.10</code>?</summary>
<p>O primeiro sim, porque <code>172.16.0.0/12</code> vai de 172.16.0.0 a 172.31.255.255. O segundo está fora da faixa e é público.</p>
</details>

<details>
<summary>Quantos hosts cabem numa <code>/26</code>?</summary>
<p>64 endereços, 62 utilizáveis: o primeiro é o endereço de rede e o último é o broadcast. São 6 bits de host, 2⁶ = 64.</p>
</details>

<details>
<summary>Por que planejar faixas privadas diferentes para cada ambiente e escritório?</summary>
<p>Porque duas redes com a mesma faixa não podem ser conectadas por VPN ou peering sem NAT no meio. Escolher faixas distintas desde o início evita esse retrabalho.</p>
</details>
