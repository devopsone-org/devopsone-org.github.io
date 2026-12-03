---
title: "Ethernet, endereço MAC e switches"
description: "Como um switch aprende para onde encaminhar cada quadro, sem nenhuma configuração manual."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/redes-fundamentos-topologias-e-tipos]
related: [redes/arp-e-ndp, redes/vlans-e-trunks, redes/spanning-tree-protocol-stp]
fontes:
  - { titulo: "Wikipedia: Ethernet frame", url: "https://en.wikipedia.org/wiki/Ethernet_frame" }
  - { titulo: "Linux Kernel Docs: Ethernet Bridging", url: "https://docs.kernel.org/networking/bridge.html" }
  - { titulo: "Cloudflare: O que é um switch de rede?", url: "https://www.cloudflare.com/pt-br/learning/network-layer/what-is-a-network-switch/" }
---

![Terminal animado num switch feito com bridge Linux: a tabela MAC começa vazia, um ping entre pc e pc2 faz o switch aprender os dois MACs nas portas p1 e p2, e uma captura no r1 mostra que só o primeiro quadro, ainda com destino desconhecido, foi inundado](./img/ethernet-fdb-aprendizado.gif)

## Em 30 segundos

- Um quadro Ethernet carrega **MAC de destino e de origem**. O MAC só vale dentro do enlace local; entre redes, quem leva o pacote é o IP.
- O switch aprende olhando o MAC de **origem** de cada quadro e anotando a porta por onde ele entrou.
- Destino conhecido sai por uma porta só. Destino desconhecido, ou broadcast, é **inundado** para todas as portas, menos a de entrada.

## Ethernet e o quadro

**Ethernet** é a família de tecnologias mais usada em redes locais cabeadas, atuando principalmente nas camadas de enlace e física (padrões IEEE 802.3).

```
Destino MAC | Origem MAC | Tipo/Comprimento | Dados | FCS
  6 bytes       6 bytes         2 bytes      46-1500B  4 bytes
```

- **FCS (Frame Check Sequence)**: usado para detecção de erros no quadro.

## Endereço MAC

Identificador de enlace, normalmente representado por 48 bits em hexadecimal (6 octetos): `00:1A:2B:3C:4D:5E`.

MAC e IP não são a mesma coisa: MAC é o endereço no enlace local e IP é o endereço lógico para falar entre redes. Para lembrar: **switch olha MAC, roteador olha IP**.

## Como o switch aprende

1. Observa o MAC de **origem** de cada quadro recebido.
2. Associa esse MAC à porta de entrada.
3. Registra a associação na tabela MAC/CAM.

```
MAC A → Porta 1
MAC B → Porta 2
MAC C → Porta 3
```

> O switch não aprende olhando o MAC de destino. Ele aprende pelo MAC de **origem** dos quadros que recebe.

## Comportamento de encaminhamento

- **Destino conhecido**: o switch encaminha o quadro apenas pela porta associada ao MAC de destino.
- **Destino desconhecido**: o switch realiza *flooding*, ou seja, envia para todas as portas do domínio/VLAN correspondente, exceto pela porta de entrada.
- **Broadcast**: quadro endereçado a `FF:FF:FF:FF:FF:FF`, enviado a todas as portas do domínio de broadcast aplicável.

## Na prática: uma bridge Linux aprendendo MACs

Uma bridge do Linux se comporta como um switch de camada 2. Num laboratório com namespaces de rede, o switch `sw` tem três portas: `p1` liga o `pc` (MAC `02:00:00:00:00:10`), `p2` liga o `pc2` (`02:00:00:00:00:11`) e `p3` liga o roteador `r1`. A tabela de encaminhamento (a *FDB*, que nos switches de mercado se chama tabela MAC ou CAM) começa vazia:

```console
# bridge fdb show br br0 dynamic
```

Um ping do `pc` para o `pc2`, e a tabela de novo:

```console
$ ping -c1 192.168.1.11
64 bytes from 192.168.1.11: icmp_seq=1 ttl=64 time=0.172 ms

# bridge fdb show br br0 dynamic
02:00:00:00:00:10 dev p1 master br0
02:00:00:00:00:11 dev p2 master br0
```

O MAC do `pc` foi aprendido quando o primeiro quadro dele entrou pela `p1`; o do `pc2`, quando a resposta entrou pela `p2`. O `r1` não aparece porque não mandou nada.

Para ver o flooding, a tabela foi apagada de novo e o `pc` mandou três pings para o `pc2` (com as entradas ARP fixas, para não haver broadcast). Uma captura no `r1`, que não tem nada a ver com a conversa:

```console
# tcpdump -nei lan0 icmp         # no r1
02:00:00:00:00:10 > 02:00:00:00:00:11, ethertype IPv4 (0x0800), length 98:
  192.168.1.10 > 192.168.1.11: ICMP echo request, id 307, seq 1, length 64
```

Só o primeiro pedido chegou ao `r1`: o switch ainda não sabia onde estava o `02:..:11` e inundou. A resposta do `pc2` ensinou a porta, e os pedidos 2 e 3 saíram só pela `p2`.

Para ver como seria um hub, dá para zerar o tempo de envelhecimento das entradas (`ageing_time 0`). Sem conseguir guardar nada, a bridge inunda tudo, e o `r1` passa a capturar os seis quadros da conversa, pedidos e respostas. Essa é a diferença entre hub e switch na prática: num hub, todo mundo vê todo o tráfego.

As entradas aprendidas expiram depois de um tempo sem tráfego (300 segundos é o padrão comum, inclusive na bridge do Linux). É por isso que, depois de mover um servidor de porta, a conectividade volta sozinha: ou o servidor fala e o switch reaprende, ou a entrada antiga expira.

## Domínio de colisão x domínio de broadcast

- **Domínio de colisão**: região onde transmissões poderiam colidir em tecnologias compartilhadas. Em Ethernet comutada full-duplex moderna, colisões praticamente não ocorrem mais como no Ethernet compartilhado antigo.
- **Domínio de broadcast**: conjunto de dispositivos que recebem broadcasts de camada 2. VLANs podem separar domínios de broadcast (assunto do próximo post).

## Hub x Switch

| | Hub | Switch |
|---|---|---|
| Camada | Física | Enlace |
| Comportamento | Repete sinal para todas as portas | Aprende MACs, encaminha seletivamente |
| Domínio de colisão | Compartilhado | Cada porta pode ser um domínio separado |

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| o mesmo MAC aparece alternando entre duas portas | loop de camada 2, ou dois equipamentos com o mesmo MAC | `bridge fdb show` (ou `show mac address-table`) repetido algumas vezes |
| host recebe tráfego que não era para ele | flooding: destino ainda não aprendido, ou tabela MAC cheia | `tcpdump -e` no host e contagem de entradas na tabela |
| depois de mover um servidor, ele some por alguns minutos | entrada antiga na tabela apontando para a porta anterior | tabela MAC do switch; o servidor mandar qualquer quadro resolve |
| VMs clonadas com rede intermitente | MAC duplicado na mesma rede | `ip link` nas duas VMs; gerar um MAC novo |
| link sobe, mas com muitos erros de FCS | cabo, conector ou transceiver ruim | `ip -s link` e `ethtool -S` (contadores de erro de CRC) |

## Teste seu entendimento

<details>
<summary>Por que o switch aprende pelo MAC de origem, e não pelo de destino?</summary>
<p>Porque o MAC de origem diz quem está atrás da porta por onde o quadro entrou. O destino só diz para onde o quadro quer ir, e é justamente isso que o switch ainda está tentando descobrir.</p>
</details>

<details>
<summary>No laboratório, por que só o primeiro ping chegou ao <code>r1</code>?</summary>
<p>Porque, com a tabela vazia, o MAC do <code>pc2</code> era desconhecido e o switch inundou o quadro. A resposta do <code>pc2</code> ensinou em que porta ele estava, e os quadros seguintes saíram só por ela.</p>
</details>

<details>
<summary>Um broadcast (<code>ff:ff:ff:ff:ff:ff</code>) é encaminhado para quais portas?</summary>
<p>Para todas as portas do mesmo domínio de broadcast (a mesma VLAN), exceto a porta por onde entrou. Broadcast nunca vira entrada na tabela MAC, porque não é endereço de origem de ninguém.</p>
</details>
