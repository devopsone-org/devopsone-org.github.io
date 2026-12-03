---
title: "ARP e NDP: descobrindo vizinhos na rede"
description: "Como um host descobre o endereço MAC correspondente a um IP na mesma rede local."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ethernet-mac-e-switches, redes/ipv4-enderecamento-essencial]
related: [redes/ipv6-enderecamento, redes/roteamento-ip-estatico-e-dinamico]
fontes:
  - { titulo: "RFC 826: An Ethernet Address Resolution Protocol", url: "https://datatracker.ietf.org/doc/html/rfc826" }
  - { titulo: "RFC 4861: Neighbor Discovery for IPv6", url: "https://datatracker.ietf.org/doc/html/rfc4861" }
  - { titulo: "Wikipedia: Address Resolution Protocol", url: "https://pt.wikipedia.org/wiki/Address_Resolution_Protocol" }
---

![Diagrama de sequência animado entre pc, r1 e srv: o pc pergunta em broadcast quem tem 192.168.1.1, o gateway r1 responde com o próprio MAC, o pc manda o pacote para 203.0.113.10 usando o MAC do r1, e o r1 repassa ao srv com um quadro novo](./img/arp-gateway.gif)

## Em 30 segundos

- Para mandar um quadro Ethernet, o host precisa do **MAC** do próximo salto. O **ARP** descobre esse MAC a partir do IP, com uma pergunta em broadcast.
- Se o destino está em **outra rede**, o host não pergunta pelo destino: pergunta pelo MAC do **gateway**.
- No IPv6, o **NDP** faz o mesmo trabalho com ICMPv6 em multicast, e ainda descobre roteadores e prefixos.

## ARP

```
pc: "quem tem 192.168.1.1? responda para 192.168.1.10"   (broadcast, ff:ff:ff:ff:ff:ff)
r1: "192.168.1.1 está em ae:b3:86:4f:a5:cb"              (unicast, direto ao pc)
```

A resposta vai para o **cache ARP** (a tabela de vizinhos), que evita repetir a pergunta a cada pacote. No Linux, as entradas passam por estados: `REACHABLE` (confirmada há pouco), `STALE` (válida, mas precisa ser reconfirmada no próximo uso), `FAILED` (ninguém respondeu).

## Quando o destino está em outra rede

O host compara o IP de destino com a própria rede. Se estiver fora, consulta a tabela de rotas, acha o gateway e resolve o MAC **dele**. O pacote IP vai com o destino final; o quadro Ethernet vai com o MAC do roteador. A cada salto, o roteador monta um quadro novo, com os MACs do próximo enlace.

## Na prática: capturando ARP e NDP

Num laboratório com namespaces de rede do Linux: `pc` (192.168.1.10) e `pc2` (192.168.1.11) na mesma LAN, `r1` como gateway (192.168.1.1) e um servidor em outra rede, 203.0.113.10. Com o cache vazio, um ping para o servidor:

```console
$ ip neigh flush all
$ tcpdump -lni eth0 -e arp &
$ ping -c1 203.0.113.10
3e:0f:e9:8b:46:27 > ff:ff:ff:ff:ff:ff, ethertype ARP (0x0806), length 42: Request who-has 192.168.1.1 tell 192.168.1.10, length 28
ae:b3:86:4f:a5:cb > 3e:0f:e9:8b:46:27, ethertype ARP (0x0806), length 42: Reply 192.168.1.1 is-at ae:b3:86:4f:a5:cb, length 28

$ ip neigh
192.168.1.1 dev eth0 lladdr ae:b3:86:4f:a5:cb REACHABLE
```

O ping foi para 203.0.113.10, e a pergunta ARP foi pelo 192.168.1.1, o gateway. O servidor nem aparece na tabela de vizinhos. Para um host da mesma rede, o `arping` faz a pergunta diretamente:

```console
$ arping -c 2 -I eth0 192.168.1.11
ARPING 192.168.1.11
42 bytes from 76:f2:6f:45:c2:43 (192.168.1.11): index=0 time=24.725 usec
42 bytes from 76:f2:6f:45:c2:43 (192.168.1.11): index=1 time=21.513 usec
```

O `arping` é útil quando o ping falha: se o ARP responde, o host está vivo na camada 2 e o problema é firewall ou camada acima. Agora em IPv6, com endereços `fd00:1::10` e `fd00:1::11`:

```console
$ ping -c1 fd00:1::11
IP6 fd00:1::10 > ff02::1:ff00:11: ICMP6, neighbor solicitation, who has fd00:1::11, length 32
IP6 fd00:1::11 > fd00:1::10: ICMP6, neighbor advertisement, tgt is fd00:1::11, length 32

$ ip -6 neigh
fd00:1::11 dev eth0 lladdr 76:f2:6f:45:c2:43 REACHABLE
```

A pergunta não foi para todo mundo: foi para `ff02::1:ff00:11`, o grupo multicast *solicited-node* formado com o final do endereço procurado. Num switch com MLD snooping, só as portas interessadas recebem.

## NDP: mais que ARP

| Mensagem ICMPv6 | Papel |
|---|---|
| Neighbor Solicitation (135) | "quem tem este IPv6?" e detecção de endereço duplicado (DAD) |
| Neighbor Advertisement (136) | a resposta com o MAC |
| Router Solicitation (133) | o host pede anúncios de roteadores |
| Router Advertisement (134) | prefixos, gateway, MTU e flags para SLAAC/DHCPv6 |
| Redirect (137) | indica um próximo salto melhor |

## Gratuitous ARP e ARP spoofing

- **Gratuitous ARP**: o host anuncia o próprio par IP/MAC sem ninguém perguntar. Clusters com IP virtual (keepalived, VRRP) usam isso no failover para os vizinhos atualizarem o cache na hora.
- **ARP spoofing**: um atacante na mesma rede anuncia o IP do gateway com o próprio MAC e passa a receber o tráfego dos outros. A defesa fica no switch (Dynamic ARP Inspection, apoiada no DHCP snooping) e na criptografia ponta a ponta, que torna o tráfego interceptado inútil. No IPv6, o equivalente são RAs falsos, bloqueados com RA Guard.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| vizinho em `FAILED` ou `INCOMPLETE` | host desligado, VLAN errada ou cabo | `ip neigh` e `arping` |
| conectividade "pisca" e o MAC do gateway muda | IP duplicado ou ARP spoofing | `ip neigh` repetidas vezes; `arping -D` para detectar duplicidade |
| failover de IP virtual demora minutos | vizinhos com cache antigo, gratuitous ARP bloqueado | captura de ARP no momento do failover |
| IPv6 não ganha endereço global | Router Advertisement não chega | `tcpdump icmp6` procurando o tipo 134 |
| ping falha e `arping` responde | firewall no host bloqueando ICMP | regras de entrada do host |

## Teste seu entendimento

<details>
<summary>Um host pinga um servidor em outra rede. Por qual IP ele faz a pergunta ARP?</summary>
<p>Pelo IP do gateway. O pacote IP leva o endereço do servidor, mas o quadro Ethernet só vai até o próximo salto, que é o roteador.</p>
</details>

<details>
<summary>Por que o NDP é mais eficiente que o ARP numa rede grande?</summary>
<p>Porque a pergunta vai para um grupo multicast formado com o final do endereço procurado, e não para todos os hosts. Só as interfaces daquele grupo processam a mensagem.</p>
</details>

<details>
<summary>Para que serve o gratuitous ARP num failover de IP virtual?</summary>
<p>O servidor que assume o IP anuncia o novo par IP/MAC sem esperar perguntas. Os vizinhos atualizam o cache imediatamente e passam a mandar o tráfego para a máquina nova.</p>
</details>
