---
title: "DHCP: configuração automática de rede"
description: "Como um dispositivo novo na rede recebe IP, máscara, gateway e DNS sem intervenção manual."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ipv4-enderecamento-essencial]
related: [redes/dns-sistema-de-nomes-de-dominio, redes/arp-e-ndp]
fontes:
  - { titulo: "RFC 2131: Dynamic Host Configuration Protocol", url: "https://datatracker.ietf.org/doc/html/rfc2131" }
  - { titulo: "Microsoft Learn: DHCP (Dynamic Host Configuration Protocol)", url: "https://learn.microsoft.com/pt-br/windows-server/networking/technologies/dhcp/dhcp-top" }
  - { titulo: "AWS: DHCP option sets na VPC", url: "https://docs.aws.amazon.com/vpc/latest/userguide/VPC_DHCP_Options.html" }
---

![Diagrama de sequência animado do DHCP capturado no laboratório: o cliente sem IP manda Discover em broadcast, o servidor oferece 192.168.1.130, o cliente pede esse endereço e o servidor confirma com ACK por 86400 segundos, junto com gateway, máscara e DNS](./img/dhcp-dora-lab.gif)

## Em 30 segundos

- O **DHCP** entrega a um host novo tudo o que ele precisa para entrar na rede: IP, máscara, gateway, DNS e o prazo da concessão (**lease**).
- São quatro mensagens, **DORA**: Discover, Offer, Request, ACK. As duas primeiras do cliente vão em broadcast, porque ele ainda não tem endereço.
- Broadcast não atravessa roteador. Para um servidor DHCP central atender várias redes, cada roteador precisa de um **DHCP relay**.

## O que o DHCP fornece

| Opção (número) | Exemplo |
|---|---|
| endereço IP (campo *yiaddr*) | 192.168.1.130 |
| máscara (1) | 255.255.255.0 |
| gateway (3) | 192.168.1.1 |
| DNS (6) | 192.168.1.1 |
| tempo de lease (51) | 86400 s |
| domínio de busca (15), NTP (42), servidor de boot (66, 67) | conforme a rede |

## DORA

| Mensagem | De → para | Por quê |
|---|---|---|
| **Discover** | `0.0.0.0:68` → `255.255.255.255:67` | o cliente não tem IP nem sabe onde está o servidor |
| **Offer** | servidor → cliente | proposta de endereço e opções |
| **Request** | cliente → broadcast | aceita uma oferta; em broadcast para os outros servidores saberem que perderam |
| **ACK** | servidor → cliente | concessão confirmada; o cliente configura a interface |

Na metade do lease (T1), o cliente tenta renovar direto com o servidor, em unicast. Se não conseguir até 87,5% (T2), tenta qualquer servidor em broadcast. Se o lease vence, ele perde o endereço.

## Na prática: DORA capturado

Num laboratório com namespaces de rede do Linux, o roteador `r1` roda o `udhcpd` do BusyBox na LAN 192.168.1.0/24:

```
start 192.168.1.100
end 192.168.1.150
interface lan0
opt router 192.168.1.1
opt dns 192.168.1.1
opt subnet 255.255.255.0
opt lease 86400
```

Um cliente novo, `pc3`, sem endereço nenhum, pede configuração:

```console
$ udhcpc -i eth0 -n -q
udhcpc: started, v1.36.1
udhcpc: broadcasting discover
udhcpc: broadcasting select for 192.168.1.130, server 192.168.1.1
udhcpc: lease of 192.168.1.130 obtained from 192.168.1.1, lease time 86400
```

Ao mesmo tempo, `tcpdump -v` no roteador (trechos):

```console
0.0.0.0.68 > 255.255.255.255.67: BOOTP/DHCP, Request from da:0e:72:e4:de:0f, xid 0x64806737
    DHCP-Message (53), length 1: Discover
192.168.1.1.67 > 255.255.255.255.68: BOOTP/DHCP, Reply, xid 0x64806737
  Your-IP 192.168.1.130
    DHCP-Message (53), length 1: Offer
    Lease-Time (51), length 4: 86400
0.0.0.0.68 > 255.255.255.255.67: BOOTP/DHCP, Request from da:0e:72:e4:de:0f, xid 0x64806737, secs 2
    DHCP-Message (53), length 1: Request
    Requested-IP (50), length 4: 192.168.1.130
192.168.1.1.67 > 255.255.255.255.68: BOOTP/DHCP, Reply, xid 0x64806737
  Your-IP 192.168.1.130
    DHCP-Message (53), length 1: ACK
    Lease-Time (51), length 4: 86400
```

O `xid` é o mesmo nas quatro mensagens: é como cliente e servidor amarram uma conversa em que o cliente ainda não tem endereço. O servidor identifica o cliente pelo MAC, e é com ele que se fazem **reservas**. O resultado na interface:

```console
$ ip -br addr show eth0
eth0@if6   UP   192.168.1.130/24 fe80::d80e:72ff:fee4:de0f/64
$ ip route
default via 192.168.1.1 dev eth0 metric 202
192.168.1.0/24 dev eth0 proto kernel scope link src 192.168.1.130
```

## Conceitos operacionais

- **Pool (escopo)**: a faixa que o servidor distribui, como `192.168.1.100–150`.
- **Reserva**: um MAC recebe sempre o mesmo IP. Útil para impressoras e equipamentos que precisam de endereço previsível sem configuração manual.
- **Exclusão**: endereços dentro do escopo que não podem ser distribuídos, como o do gateway.
- **DHCP relay** (`ip helper-address` em equipamentos Cisco): o roteador recebe o broadcast e o reencaminha, em unicast, para o servidor em outra rede, preenchendo o campo *giaddr* para o servidor saber de qual escopo tirar o endereço.
- **DHCP snooping**: recurso de switch que só aceita Offers e ACKs vindos de portas confiáveis. Protege contra servidores DHCP falsos, que poderiam entregar um gateway malicioso.
- **DHCPv6** usa as portas UDP 546 (cliente) e 547 (servidor). No IPv6, o host também pode se configurar sozinho com SLAAC.

Na nuvem, o DHCP existe mas fica invisível: a VPC entrega IP, gateway e DNS às instâncias, e o que você controla são as *DHCP option sets* (domínio e servidores DNS).

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| host com `169.254.x.x` | nenhum Offer chegou | `tcpdump -ni eth0 port 67 or port 68` no cliente |
| funciona numa VLAN e não em outra | falta o relay no roteador daquela VLAN | captura no servidor: o Discover chega? |
| `no free leases` no log do servidor | pool esgotado | leases ativos contra o tamanho do pool; diminua o lease em redes de visitantes |
| clientes com gateway estranho | servidor DHCP falso na rede (rogue) | o `server` no log do cliente; ative DHCP snooping |
| IP duplicado na rede | endereço fixo configurado dentro do pool | exclua a faixa de IPs fixos do escopo |

## Teste seu entendimento

<details>
<summary>Por que o Discover é enviado de <code>0.0.0.0</code> para <code>255.255.255.255</code>?</summary>
<p>Porque o cliente ainda não tem endereço e não sabe onde está o servidor. A origem é "nenhum endereço" e o destino é o broadcast da rede local.</p>
</details>

<details>
<summary>Um servidor DHCP central atende dez VLANs. O que cada roteador precisa ter?</summary>
<p>Um DHCP relay configurado na interface de cada VLAN, apontando para o servidor. Sem ele, o broadcast do cliente morre no roteador.</p>
</details>

<details>
<summary>O que acontece na metade do lease?</summary>
<p>O cliente tenta renovar a concessão diretamente com o servidor que a deu. Se não conseguir até 87,5% do prazo, tenta qualquer servidor por broadcast, e só perde o endereço se o lease vencer.</p>
</details>
