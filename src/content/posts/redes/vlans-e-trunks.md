---
title: "VLANs e Trunks"
description: "Como separar logicamente uma rede física em vários domínios de broadcast independentes."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ethernet-mac-e-switches]
related: [redes/spanning-tree-protocol-stp, redes/roteamento-ip-estatico-e-dinamico]
fontes:
  - { titulo: "Wikipedia: IEEE 802.1Q", url: "https://en.wikipedia.org/wiki/IEEE_802.1Q" }
  - { titulo: "Red Hat Developer: VLAN filter support on bridge", url: "https://developers.redhat.com/blog/2017/09/14/vlan-filter-support-on-bridge" }
  - { titulo: "Wikipedia: Router on a stick", url: "https://en.wikipedia.org/wiki/Router_on_a_stick" }
---

![Diagrama de sequência animado de um ping entre VLANs: o pc manda o ICMP sem tag para o switch, o switch entrega ao r1 pelo trunk com tag vlan 10, o r1 devolve ao switch com tag vlan 20 e o switch entrega ao pc2 sem tag](./img/vlan-router-on-a-stick.gif)

## Em 30 segundos

- Uma **VLAN** divide um switch físico em vários domínios de broadcast. Hosts em VLANs diferentes não se enxergam em camada 2, mesmo ligados ao mesmo equipamento.
- Porta **access** pertence a uma VLAN e entrega quadros sem tag. Porta **trunk** carrega várias VLANs, cada quadro com uma tag 802.1Q de 4 bytes.
- Para conversar entre VLANs é preciso **roteamento**: um roteador com subinterfaces no trunk (router-on-a-stick) ou um switch de camada 3.

## O que é uma VLAN

**Virtual Local Area Network** permite separar logicamente dispositivos em redes de camada 2 distintas, mesmo compartilhando o mesmo switch físico. Padronizada pelo **IEEE 802.1Q**.

```
VLAN 10 (Financeiro)   VLAN 20 (RH)   VLAN 30 (TI)
```

Benefícios: segmentação, organização, redução de broadcast, separação lógica de grupos e apoio à segurança.

## Cada VLAN é um domínio de broadcast separado

Um broadcast na VLAN 10 **não** é encaminhado diretamente à VLAN 20 por um switch de camada 2. Comunicação entre VLANs diferentes exige roteamento (**inter-VLAN routing**).

## Porta Access x Porta Trunk

- **Porta Access**: pertence tipicamente a uma única VLAN, para tráfego de dispositivo final (ex: computador do Financeiro conectado à porta access da VLAN 10). Nesse cenário, o tráfego chega ao dispositivo final normalmente sem tag 802.1Q.
- **Porta Trunk**: transporta tráfego de **múltiplas VLANs** entre equipamentos (switch ↔ switch, switch ↔ roteador, switch ↔ servidor/hypervisor).

```
Switch A —[Trunk 802.1Q: VLAN 10, 20, 30]— Switch B
```

## Marcação 802.1Q

Adiciona uma tag ao quadro Ethernet contendo o identificador de VLAN (e outros campos relacionados).

```
Dst MAC | Src MAC | 802.1Q TAG | Type/Len | Dados | FCS
                    (VLAN ID: 12 bits, PCP, DEI, TPID)
```

- **VLAN ID**: identifica a VLAN transportada, com faixa técnica de 12 bits.
- **Native VLAN**: em trunks 802.1Q tradicionais, pode existir uma VLAN configurada para tráfego sem tag. **VLAN Padrão (PVID) não é sinônimo de VLAN Nativa (untagged)**. Configurações inconsistentes entre switches conectados podem causar problemas de segurança.

## Na prática: VLANs numa bridge Linux

A bridge do Linux também entende VLAN (com `vlan_filtering 1`). No laboratório, a porta `p1` do switch liga o `pc` na VLAN 10, a `p2` liga o `pc2` na VLAN 20 e a `p3` é um trunk até o roteador `r1`:

```console
# bridge vlan add dev p1 vid 10 pvid untagged
# bridge vlan add dev p2 vid 20 pvid untagged
# bridge vlan add dev p3 vid 10
# bridge vlan add dev p3 vid 20
# bridge vlan show
port              vlan-id
p1                10 PVID Egress Untagged
p2                20 PVID Egress Untagged
p3                10
                  20
```

`PVID` é a VLAN que recebe os quadros que chegam sem tag; `Egress Untagged` diz que a tag é retirada na saída. É a definição de porta access. Na `p3`, as duas VLANs saem com tag: é o trunk.

Primeiro teste: `pc` e `pc2` ainda na mesma sub-rede IP (192.168.1.10 e .11), mas em VLANs diferentes:

```console
$ ping -c2 -W1 192.168.1.11
2 packets transmitted, 0 received, 100% packet loss
$ ip neigh show dev eth0
192.168.1.11 INCOMPLETE
```

O ARP do `pc` é um broadcast, e o broadcast da VLAN 10 não chega à VLAN 20. Nem chega a ser uma questão de IP: o `pc` não descobre o MAC do vizinho.

Agora cada VLAN com sua sub-rede (192.168.10.0/24 e 192.168.20.0/24) e o `r1` com uma subinterface por VLAN no trunk:

```console
# ip link add link lan0 name lan0.10 type vlan id 10
# ip link add link lan0 name lan0.20 type vlan id 20
# ip addr add 192.168.10.1/24 dev lan0.10
# ip addr add 192.168.20.1/24 dev lan0.20
$ traceroute -n 192.168.20.10            # no pc
 1  192.168.10.1  0.009 ms  0.007 ms  0.007 ms
 2  192.168.20.10  0.007 ms  0.007 ms  0.006 ms
```

O pacote passa pelo roteador, como qualquer tráfego entre redes. Capturando com `tcpdump -e` nas duas portas do switch durante um ping:

```console
# tcpdump -nei p1 icmp           # porta access do pc
02:00:00:00:00:10 > 02:00:00:00:00:01, ethertype IPv4 (0x0800), length 98: ...

# tcpdump -nei p3 icmp           # trunk até o r1
02:00:00:00:00:10 > 02:00:00:00:00:01, ethertype 802.1Q (0x8100), length 102: vlan 10, p 0, ...
02:00:00:00:00:01 > 02:00:00:00:00:11, ethertype 802.1Q (0x8100), length 102: vlan 20, p 0, ...
```

Na porta access, quadro comum de 98 bytes. No trunk, o mesmo quadro com 4 bytes a mais (102): a tag `vlan 10` na ida até o roteador, e `vlan 20` na volta, já roteado para a outra VLAN. O mesmo pacote atravessa o trunk duas vezes, o que é a principal limitação do router-on-a-stick: todo o tráfego entre VLANs divide a banda de um único link.

## Inter-VLAN Routing

Como VLANs diferentes não se comunicam diretamente na camada 2, a comunicação entre elas exige um roteador ou switch de camada 3.

```
VLAN 10 → L3 (roteador ou switch de camada 3) → VLAN 20
```

**Router-on-a-stick**: um roteador usa subinterfaces em uma única interface física trunk para rotear entre VLANs, cada subinterface associada a uma VLAN.

```
Subinterface VLAN 10: 192.168.10.1/24
Subinterface VLAN 20: 192.168.20.1/24
```

VLAN é conceito de camada 2 e sub-rede IP é de camada 3. Normalmente cada VLAN fica associada a uma sub-rede, mas isso é convenção, não obrigação técnica.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| host não pega IP por DHCP depois de mudar de porta | porta access na VLAN errada | configuração da porta no switch; `tcpdump` no host vendo de qual rede chegam broadcasts |
| uma VLAN funciona entre dois switches e outra não | VLAN não liberada no trunk (allowed list) | `bridge vlan show` ou `show interfaces trunk` nas duas pontas |
| tráfego "vaza" entre VLANs pelo trunk | native VLAN diferente nas duas pontas | compare a native VLAN; em equipamentos Cisco, o CDP costuma avisar |
| ping entre VLANs falha, dentro da mesma VLAN funciona | gateway errado no host, ou subinterface sem a tag certa | `ip route` no host; `ip -d link show` na subinterface |
| pacotes grandes falham só em trunk | equipamento intermediário sem suporte aos 4 bytes da tag | `ping -M do -s 1472` através do trunk |

## Teste seu entendimento

<details>
<summary>Dois hosts na mesma sub-rede IP, mas em VLANs diferentes, conseguem se comunicar?</summary>
<p>Não diretamente. O ARP é um broadcast e fica preso na VLAN de origem, então um nunca descobre o MAC do outro. Foi o que aconteceu no laboratório: o vizinho ficou <code>INCOMPLETE</code>.</p>
</details>

<details>
<summary>O que muda num quadro quando ele passa de uma porta access para um trunk?</summary>
<p>O switch insere a tag 802.1Q, com o número da VLAN, entre o MAC de origem e o EtherType. O quadro fica 4 bytes maior. Ao sair por outra porta access, a tag é retirada.</p>
</details>

<details>
<summary>Por que o tráfego entre VLANs passa duas vezes pelo trunk no router-on-a-stick?</summary>
<p>Porque o roteador está do outro lado do trunk: o pacote sobe pela VLAN de origem até ele e desce pela VLAN de destino. Com muito tráfego entre VLANs, um switch de camada 3 roteando internamente evita esse gargalo.</p>
</details>
