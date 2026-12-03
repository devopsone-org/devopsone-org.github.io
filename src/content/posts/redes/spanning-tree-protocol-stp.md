---
title: "STP: Spanning Tree Protocol"
description: "Como manter redundância física entre switches sem que a rede entre em loop infinito de broadcast."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ethernet-mac-e-switches]
related: [redes/vlans-e-trunks]
fontes:
  - { titulo: "Wikipedia: Spanning Tree Protocol", url: "https://en.wikipedia.org/wiki/Spanning_Tree_Protocol" }
  - { titulo: "Linux Kernel Docs: Ethernet Bridging", url: "https://docs.kernel.org/networking/bridge.html" }
  - { titulo: "Cisco: Understanding Rapid Spanning Tree Protocol (802.1w)", url: "https://www.cisco.com/c/en/us/support/docs/lan-switching/spanning-tree-protocol/24062-146.html" }
---

![Máquina de estados animada de uma porta STP: a porta bloqueada do sw3 passa para listening quando a root port cai, para learning depois de 15 segundos, para forwarding aos 31 segundos, e volta a blocking quando o link principal retorna](./img/stp-estados-porta.gif)

## Em 30 segundos

- Quadros Ethernet não têm TTL. Com dois caminhos entre switches, um único broadcast circula para sempre e se multiplica: é a **tempestade de broadcast**.
- O **STP** elege uma **root bridge** (menor Bridge ID) e deixa ativo só um caminho até ela, bloqueando as portas redundantes.
- Quando o caminho ativo cai, uma porta bloqueada assume. No STP clássico isso leva **30 a 50 segundos**; no RSTP, poucos segundos.

## Por que o STP existe

Redundância física entre switches é desejável para alta disponibilidade, mas múltiplos caminhos ativos de camada 2 ao mesmo tempo podem gerar **loops**, e um loop de camada 2 é especialmente perigoso porque quadros Ethernet não possuem um campo equivalente ao TTL do IP para impedir circulação indefinida.

```
Sem STP: broadcast circula infinitamente, gerando loop
Com STP: redundância física permanece, mas a topologia lógica fica livre de loop
```

## Problemas causados por loops

- Broadcast storm (tempestade de broadcast).
- Múltiplas cópias do mesmo quadro chegando ao destino.
- Instabilidade da tabela MAC (o switch vê o mesmo MAC "trocando" de porta repetidamente).
- Indisponibilidade geral da rede.

## Como o STP funciona

**STP (IEEE 802.1D)** constrói uma árvore lógica sem ciclos sobre a topologia física redundante.

1. **Root Bridge**: o switch eleito como raiz da árvore, com base no critério de menor Bridge ID (que envolve prioridade + identificador do switch).
2. **Root Port**: em cada switch não raiz, a porta com melhor caminho até a Root Bridge.
3. **Designated Port**: porta escolhida para encaminhar tráfego em determinado segmento.
4. **Porta Bloqueada/Não Designada**: caminho redundante é impedido de encaminhar tráfego normal, evitando o loop, mas permanecendo disponível como backup.

## BPDU e estados clássicos

Switches trocam **BPDUs (Bridge Protocol Data Units)** para construir e manter a topologia. Estados clássicos do 802.1D: Blocking, Listening, Learning, Forwarding, Disabled.

- **Learning**: aprende endereços MAC.
- **Forwarding**: encaminha tráfego normalmente.

## Na prática: três switches em triângulo

Num laboratório com namespaces de rede, três bridges Linux (`sw1`, `sw2` e `sw3`) foram ligadas em triângulo, com um host em `sw1` (`h1`, 10.0.0.1) e outro em `sw3` (`h2`, 10.0.0.2). Primeiro, **sem STP**. O `h1` manda um único pedido ARP, e o `h2` conta o que recebe durante cerca de 2 segundos:

```console
$ arping -c1 -I eth0 10.0.0.99            # no h1: um pedido só
# tcpdump -lni eth0 arp | wc -l           # no h2, por ~2 s
130761
```

Um ARP virou mais de 130 mil cópias. O quadro dá voltas no triângulo nos dois sentidos, e cada switch entrega uma cópia ao host a cada volta. Nesse meio tempo, a tabela MAC do `sw2` não para quieta:

```console
# bridge fdb show br br0 | grep 00:a1      # no sw2, repetido
02:00:00:00:00:a1 dev a3 master br0
02:00:00:00:00:a1 dev a1 master br0
02:00:00:00:00:a1 dev a3 master br0
02:00:00:00:00:a1 dev a1 master br0
```

O MAC do `h1` "pula" de porta, porque as cópias chegam pelos dois lados. Num switch de verdade é a mensagem de *MAC flapping* no log. A tempestade só parou derrubando os links.

Agora as mesmas bridges com `stp_state 1` e a `sw1` com prioridade 4096 (as outras ficam no padrão, 32768). Logo depois de subir, as portas passam por `listening` e uma delas já começa em `blocking`. Trinta segundos depois (saída resumida, sem os flags de cada porta):

```console
== sw1
a2  state forwarding     a3  state forwarding     hp  state forwarding
bridge_id 1000.02:00:00:00:01:00  root_port 0  root_path_cost 0
== sw2
a1  state forwarding     a3  state forwarding
bridge_id 8000.02:00:00:00:02:00  root_port 1  root_path_cost 2
== sw3
a2  state blocking       a1  state forwarding     hp  state forwarding
bridge_id 8000.02:00:00:00:03:00  root_port 1  root_path_cost 2
```

O Bridge ID é a prioridade em hexadecimal (`1000` = 4096, `8000` = 32768) seguida do MAC da bridge. A `sw1` tem o menor e virou root: custo 0, sem root port. `sw2` e `sw3` chegam a ela por custo 2, pelos links diretos. Sobrou o segmento entre `sw2` e `sw3`, que fecharia o loop. Os dois lados têm o mesmo custo até a raiz, então o desempate é pelo Bridge ID: a `sw2` (menor) fica com a porta designada, e a `a2` da `sw3` bloqueia.

Para testar o failover, o link entre `sw1` e `sw3` foi desligado enquanto um script acompanhava a porta bloqueada:

```console
t=0s  sw3 a2 state listening
t=15s sw3 a2 state learning
t=31s sw3 a2 state forwarding
```

Foram 31 segundos sem conectividade entre `h1` e `h2`: 15 em listening e 15 em learning (o *forward delay*, duas vezes). E esse foi o caso rápido, porque a `sw3` percebeu a queda na própria porta. Se a falha fosse em outro ponto, a `sw3` só notaria quando as BPDUs parassem de chegar, depois do *max age* de 20 segundos, e o total passaria de 50.

## RSTP: convergência mais rápida

**Rapid Spanning Tree Protocol (IEEE 802.1w)** oferece convergência bem mais rápida que o STP clássico, com estados simplificados: Discarding, Learning, Forwarding.

## Convergência

O tempo/processo necessário para a rede recalcular um caminho válido após uma mudança de topologia.

```
Link falha → STP recalcula → caminho redundante assume
```

O custo do STP é baseado na velocidade dos enlaces, conforme valores definidos pelo protocolo. O caminho de menor custo total até a raiz é o preferido.

> O STP não é protocolo de roteamento; ele só evita loops na camada 2. E a Root Bridge é escolhida pelo **menor** Bridge ID, não pelo maior.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| rede inteira lenta ou parada, CPU dos switches alta, LEDs piscando juntos | loop sem STP (ou com STP desligado numa porta) | contadores de broadcast por porta; logs de MAC flapping |
| um switch de acesso virou root bridge | prioridade padrão em todos e o MAC dele é o menor | `show spanning-tree root` ou `ip -d link show br0` (`designated_root`) |
| 30 segundos sem rede toda vez que um PC liga | porta de acesso passando por listening e learning | habilite PortFast (edge port) nas portas de host |
| switch levado de casa derruba um andar | equipamento mandando BPDU numa porta de usuário | BPDU Guard nas portas de acesso desliga a porta ao receber BPDU |
| failover demora quase um minuto | STP clássico 802.1D | migre para RSTP (802.1w) ou MSTP |

## Teste seu entendimento

<details>
<summary>No laboratório, por que foi a porta <code>a2</code> da <code>sw3</code> que bloqueou, e não a <code>a3</code> da <code>sw2</code>?</summary>
<p>Nesse segmento, as duas pontas tinham o mesmo custo até a raiz (2). O desempate é pelo Bridge ID: a <code>sw2</code> tem MAC menor com a mesma prioridade, então a porta dela ficou designada e a da <code>sw3</code> bloqueou.</p>
</details>

<details>
<summary>Como garantir que um switch específico seja sempre a root bridge?</summary>
<p>Configurando nele a menor prioridade (por exemplo, 4096), em vez de deixar a eleição para o MAC. Em redes reais, a root fica no núcleo, e um segundo switch do núcleo recebe a prioridade logo acima, como reserva.</p>
</details>

<details>
<summary>Por que um loop de camada 2 derruba a rede, e um loop de roteamento IP normalmente não?</summary>
<p>Porque o pacote IP tem TTL: a cada salto ele diminui, e o pacote é descartado ao chegar a zero. O quadro Ethernet não tem campo equivalente, e os switches ainda multiplicam os broadcasts a cada volta.</p>
</details>
