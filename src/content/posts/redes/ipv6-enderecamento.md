---
title: "IPv6: endereçamento e conceitos essenciais"
description: "Como o IPv6 resolve o esgotamento de endereços do IPv4 com um espaço de endereçamento absurdamente maior."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ipv4-enderecamento-essencial]
related: [redes/arp-e-ndp, redes/dhcp-configuracao-automatica-de-rede]
fontes:
  - { titulo: "IPv6.br (NIC.br)", url: "https://ipv6.br/" }
  - { titulo: "RFC 4291: IP Version 6 Addressing Architecture", url: "https://datatracker.ietf.org/doc/html/rfc4291" }
  - { titulo: "Google: Estatísticas de IPv6", url: "https://www.google.com/intl/pt-BR/ipv6/statistics.html" }
---

![Comparação animada entre IPv4 e IPv6: notação 192.168.1.10 contra fd00:1::10; resolução de MAC por ARP em broadcast contra NDP em multicast; broadcast existe no IPv4 e não existe no IPv6; endereços por DHCP contra SLAAC ou DHCPv6; NAT como regra contra NAT em geral desnecessário; rede local /24 comum contra /64 sempre](./img/ipv6-vs-ipv4.gif)

## Em 30 segundos

- Um IPv6 tem **128 bits**, escritos em 8 grupos hexadecimais. A rede local padrão é uma **/64**: 64 bits de prefixo, 64 de identificador de interface.
- Toda interface com IPv6 tem pelo menos um endereço **link-local** (`fe80::/10`), criado sozinha, mesmo sem roteador nem DHCP.
- Não existe broadcast. ARP vira **NDP** (ICMPv6 em multicast), e o host pode se configurar sozinho com **SLAAC** a partir do anúncio do roteador.

## Estrutura do endereço

IPv6 usa endereços de **128 bits**, escritos em 8 grupos de 16 bits em hexadecimal, separados por dois-pontos.

```
2001:0db8:0000:0000:0000:ff00:0042:8329
```

## Regras de abreviação

1. **Remover zeros à esquerda** em cada grupo: `0db8` → `db8`, `0042` → `42`.
2. **`::` substitui uma sequência contínua de grupos zero**, mas só pode aparecer **uma vez** no mesmo endereço.

```
Resultado final: 2001:db8::ff00:42:8329
```

## Tipos de endereço

- **Unicast**: identifica uma única interface.
- **Multicast**: um emissor para um grupo. O IPv6 **não tem broadcast tradicional** e usa multicast para as funções correspondentes.
- **Anycast**: mesmo endereço atribuído logicamente a múltiplas interfaces; o roteamento entrega à instância considerada mais próxima segundo a métrica.

## Endereços especiais

- **Loopback**: `::1` (equivalente conceitual ao `127.0.0.1` do IPv4).
- **Unspecified**: `::`, o endereço não especificado.
- **Link-local**: `fe80::/10`, usado no enlace local, importante para descoberta de vizinhos e autoconfiguração, não roteado normalmente além do enlace.
- **Unique Local Address (ULA)**: `fc00::/7`, usado para comunicação interna, conceito próximo ao dos endereços privados do IPv4.
- **Prefixo /64**: muitas redes IPv6 usam 64 bits para prefixo de sub-rede e 64 bits para identificador de interface.

## SLAAC e DHCPv6

- **SLAAC (Stateless Address Autoconfiguration)**: permite que hosts configurem endereços usando informações anunciadas pelo roteador, sem precisar de um servidor DHCP.
- **DHCPv6**: também pode fornecer parâmetros e/ou endereçamento, dependendo do modo adotado.

## NDP substitui várias funções do ARP

**Neighbor Discovery Protocol (NDP)** substitui várias funções tradicionalmente realizadas pelo ARP no IPv4, usando ICMPv6: descoberta de vizinhos, de roteadores e resolução de endereços.

> IPv6 não usa pontos decimais: o formato é hexadecimal separado por dois-pontos. E atenção: `::1` é loopback e `fe80::/10` é link-local. Confundir as duas é um erro comum.

## Na prática: endereços reais do laboratório

Num laboratório com namespaces de rede do Linux, um cliente recebeu um endereço por DHCP e, sem nenhuma configuração, ganhou também um link-local:

```console
$ ip -br addr show eth0
eth0@if6   UP   192.168.1.130/24 fe80::d80e:72ff:fee4:de0f/64
```

O MAC dessa interface era `da:0e:72:e4:de:0f`. O link-local saiu dele pelo método **EUI-64**: o MAC é partido ao meio, recebe `ff:fe` no centro e tem o 7º bit do primeiro byte invertido (`da` → `d8`):

```python
>>> mac = "da:0e:72:e4:de:0f"
>>> b = bytearray(int(x, 16) for x in mac.split(":")); b[0] ^= 2
>>> "fe80::%02x%02x:%02xff:fe%02x:%02x%02x" % tuple(b)
'fe80::d80e:72ff:fee4:de0f'
```

Por expor o MAC, sistemas modernos usam identificadores aleatórios (*privacy extensions*, RFC 4941, e *stable privacy*, RFC 7217) para os endereços globais. O `ipaddress` do Python também ajuda a abreviar e classificar:

```console
$ python3 v6.py    # saída resumida
2001:db8::ff00:42:8329 | 2001:0db8:0000:0000:0000:ff00:0042:8329
::1                          link_local=False private=True  multicast=False
fe80::d80e:72ff:fee4:de0f    link_local=True  private=True  multicast=False
fd00:1::10                   link_local=False private=True  multicast=False
ff02::1                      link_local=False private=False multicast=True
ff02::1:ff00:11              link_local=False private=False multicast=True
```

O `ff02::1:ff00:11` é um endereço **solicited-node**: o NDP pergunta "quem tem `fd00:1::11`?" para esse grupo multicast, montado com os últimos 24 bits do endereço procurado, e só as interfaces com final `00:11` processam a pergunta. É o substituto eficiente do broadcast do ARP; a captura está no post de [[arp-e-ndp|ARP e NDP]].

E o tamanho das coisas:

```python
>>> ip.ip_network("2001:db8:abcd::/48").num_addresses // 2**64   # quantas /64 numa /48
65536
>>> ip.ip_network("fd00:1::/64").num_addresses
18446744073709551616
```

Um site recebe normalmente uma /48 ou /56 do provedor, e cada rede local é uma /64. Com 18 quintilhões de endereços por rede, varrer a sub-rede inteira atrás de hosts, como se faz no IPv4, deixa de ser viável.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| host sem IPv6 global, só `fe80::` | roteador não está enviando Router Advertisement | `rdisc6 eth0` ou `tcpdump icmp6` procurando RA |
| sites lentos para abrir, depois funcionam | IPv6 anunciado mas sem rota real; o cliente espera o timeout e cai para IPv4 | `curl -6 -v` e `curl -4 -v` |
| `ping fe80::1` falha com "Invalid argument" | link-local precisa da interface | `ping fe80::1%eth0` |
| firewall de IPv4 perfeito, serviço exposto em IPv6 | regras só no `iptables`, nada no `ip6tables`/nftables | `ss -ltn` mostrando `[::]:porta` |
| SLAAC e DHCPv6 dando endereços diferentes | flags M e O do RA mal configuradas | capture o RA e veja os flags |

## Teste seu entendimento

<details>
<summary>Como abreviar <code>2001:0db8:0000:0000:0000:ff00:0042:8329</code>?</summary>
<p><code>2001:db8::ff00:42:8329</code>. Tiram-se os zeros à esquerda de cada grupo e a maior sequência de grupos zero vira <code>::</code>, que só pode aparecer uma vez.</p>
</details>

<details>
<summary>Uma interface sem roteador e sem DHCP tem algum endereço IPv6?</summary>
<p>Sim, o link-local <code>fe80::/10</code>, criado automaticamente. Ele serve para falar com vizinhos do mesmo enlace e para o próprio NDP, mas não é roteado.</p>
</details>

<details>
<summary>Por que o IPv6 não precisa de broadcast?</summary>
<p>Porque as funções que dependiam dele usam multicast. A resolução de endereço, por exemplo, vai para o grupo solicited-node do endereço procurado, e só as interfaces interessadas processam a mensagem.</p>
</details>
