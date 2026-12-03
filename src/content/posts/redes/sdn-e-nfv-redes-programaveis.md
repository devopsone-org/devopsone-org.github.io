---
title: "SDN e NFV: redes programáveis e funções virtualizadas"
description: "Como software passou a controlar decisões de rede que antes exigiam appliances físicos dedicados."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/roteamento-ip-estatico-e-dinamico]
related: [redes/mpls-multiprotocol-label-switching]
fontes:
  - { titulo: "Red Hat: O que é rede definida por software (SDN)?", url: "https://www.redhat.com/pt-br/topics/hyperconverged-infrastructure/what-is-software-defined-networking" }
  - { titulo: "Red Hat: O que é NFV?", url: "https://www.redhat.com/pt-br/topics/virtualization/what-is-nfv" }
  - { titulo: "Open vSwitch: OVS Advanced Features tutorial", url: "https://docs.openvswitch.org/en/latest/tutorials/ovs-advanced/" }
---

![Diagrama animado de SDN: uma caixa de controle instala regras com ovs-ofctl add-flow num Open vSwitch br0, que encaminha tráfego para os hosts hA, hB e hC; a ligação para hC na porta 80 aparece bloqueada pela regra priority 200 que descarta TCP de hA para hC:80](./img/sdn-openflow.gif)

## Em 30 segundos

- **SDN** separa quem decide (**plano de controle**, num controlador) de quem encaminha (**plano de dados**, nos switches). O switch vira uma tabela de regras programada de fora.
- Cada regra é **match + ação**, com prioridade: "TCP de A para C na porta 80: descarta". Muito parecido com uma ACL, só que valendo para todo o encaminhamento.
- **NFV** é outra ideia: rodar firewall, roteador e load balancer como software, em VMs ou containers. SDN e NFV costumam aparecer juntos, mas um não depende do outro.

## SDN (Software-Defined Networking)

Ideia central: separar logicamente **Control Plane** e **Data Plane**, permitindo controle programável da rede.

```
Aplicações → SDN Controller → Switch A, Switch B, Switch C
```

- **Control Plane**: decide políticas, caminhos e regras de encaminhamento.
- **Data Plane**: encaminha os pacotes na prática, conforme as regras recebidas.
- **Controller**: mantém uma visão centralizada logicamente da rede e programa os dispositivos. "Centralizado logicamente" pode ser distribuído fisicamente por trás dos panos.

### Interfaces do controller

- **Northbound APIs**: conectam aplicações ao controller (automação, segurança, engenharia de tráfego).
- **Southbound interfaces**: conectam o controller aos dispositivos de rede. **OpenFlow** é um exemplo histórico importante, mas OpenFlow é uma opção, não sinônimo de SDN em geral.

### Benefícios

Automação, programabilidade, visão global, políticas consistentes, adaptação rápida a mudanças.

## Na prática: programando um Open vSwitch

O **Open vSwitch** (OVS) é o switch virtual por trás de muitas plataformas de nuvem e de SDN, e aceita regras OpenFlow. No laboratório ele roda com o datapath em espaço de usuário, com três hosts ligados: `hA` (10.1.0.1) na porta 1, `hB` (10.1.0.2) na porta 2 e `hC` (10.1.0.3) na porta 3, com servidores web nas portas 80 e 8080. Logo depois de criado, o switch tem uma única regra:

```console
# ovs-ofctl dump-flows br0
 cookie=0x0, duration=5.090s, table=0, n_packets=0, n_bytes=0, idle_age=5, priority=0 actions=NORMAL
```

`NORMAL` quer dizer "comporte-se como um switch comum", aprendendo MACs. Apagando essa regra, o switch fica sem instrução nenhuma:

```console
# ovs-ofctl del-flows br0
$ ping -c2 -W1 10.1.0.2                  # no hA
2 packets transmitted, 0 received, 100% packet loss
```

O hardware (aqui, software) continua lá, mas sem plano de controle ele não sabe o que fazer. Agora o papel do controlador, feito à mão com `ovs-ofctl`:

```console
# ovs-ofctl add-flow br0 "priority=100,arp,actions=FLOOD"
# ovs-ofctl add-flow br0 "priority=10,ip,nw_dst=10.1.0.1,actions=output:1"
# ovs-ofctl add-flow br0 "priority=10,ip,nw_dst=10.1.0.2,actions=output:2"
# ovs-ofctl add-flow br0 "priority=10,ip,nw_dst=10.1.0.3,actions=output:3"
# ovs-ofctl add-flow br0 "priority=200,tcp,nw_src=10.1.0.1,nw_dst=10.1.0.3,tp_dst=80,actions=drop"
```

ARP é inundado; IP vai direto para a porta do destino, sem aprendizado nenhum; e uma regra de prioridade maior descarta HTTP do `hA` para o `hC`. Os testes:

```console
$ ping -c3 -q 10.1.0.2                   # hA → hB
3 packets transmitted, 3 received, 0% packet loss
$ wget -qO- -T2 http://10.1.0.3/         # hA → hC:80
wget: download timed out
$ wget -qO- -T2 http://10.1.0.3:8080/    # hA → hC:8080
srv-ok
$ wget -qO- -T2 http://10.1.0.3/         # hB → hC:80
srv-ok

# ovs-ofctl dump-flows br0              (colunas de tempo removidas)
 n_packets=2, n_bytes=148, priority=200,tcp,nw_src=10.1.0.1,nw_dst=10.1.0.3,tp_dst=80 actions=drop
 n_packets=4, n_bytes=168, priority=100,arp actions=FLOOD
 n_packets=8, n_bytes=824, priority=10,ip,nw_dst=10.1.0.1 actions=output:1
 n_packets=8, n_bytes=824, priority=10,ip,nw_dst=10.1.0.2 actions=output:2
 n_packets=10, n_bytes=869, priority=10,ip,nw_dst=10.1.0.3 actions=output:3
```

Os contadores fecham com o tráfego: 2 pacotes no `drop` (o SYN e a retransmissão), 10 para o `hC` (5 de cada conexão que funcionou). O mesmo pacote TCP do `hA` para o `hC:80` casa com duas regras, a de prioridade 200 e a de prioridade 10, e vence a maior.

Num ambiente real, quem chama o equivalente ao `add-flow` é um controlador (OpenDaylight, ONOS, ou o agente de uma plataforma como o OVN no OpenStack), a partir de uma visão da rede inteira: "a VM X pode falar com Y na porta 5432" vira regras em todos os switches pelo caminho. É a mesma ideia das NetworkPolicies do Kubernetes, que os plugins de rede transformam em regras no plano de dados de cada nó.

Um detalhe que só apareceu no laboratório: com o datapath em espaço de usuário e interfaces `veth`, o TCP só funcionou depois de desligar o *offload* de checksum nos hosts (`ethtool -K eth0 tx off`). O ping passava e o HTTP não. É o tipo de problema típico de plano de dados em software.

## NFV (Network Functions Virtualization)

Ideia central: funções tradicionalmente realizadas por appliances dedicados (firewall, roteador, load balancer, IDS/IPS, gateway) passam a ser executadas **como software**.

```
Servidor físico → VMs/Containers → Firewall, Roteador, Load Balancer virtualizados
```

- **VNF (Virtual Network Function)**: implementação virtualizada de uma função de rede.
- **NFVI**: infraestrutura usada para executar as funções virtualizadas: compute, rede, armazenamento, virtualização.
- **Orquestração**: automatiza o deploy e o ciclo de vida das VNFs.

## SDN x NFV

São conceitos diferentes, mas **complementares**:

- **SDN**: foco no controle programável e no encaminhamento.
- **NFV**: foco na virtualização das funções de rede em si.

```
Exemplo conjunto:
1. NFV cria um firewall virtual.
2. SDN direciona determinado tráfego para passar por esse firewall.
```

## Service Function Chaining

Encadeia funções de rede virtualizadas em sequência (ex: Firewall → IDS → Load Balancer → Serviço), permitindo que o tráfego atravesse múltiplas funções na ordem correta.

## SD-WAN

Aplicação dos princípios de controle baseado em software em WANs: política centralizada, seleção dinâmica de caminhos, uso de múltiplos links. **SD-WAN não é sinônimo de SDN**. É uma aplicação específica de princípios similares em um contexto de WAN.

SDN não significa "rede sem hardware": os equipamentos continuam encaminhando o tráfego, o que muda é onde e como as decisões de controle são tomadas.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| switch para de encaminhar quando o controlador cai | modo *secure* sem regras de fallback | `ovs-vsctl get-fail-mode br0`; prefira regras proativas |
| tráfego cai numa regra inesperada | prioridades sobrepostas | `ovs-ofctl dump-flows` e os contadores `n_packets` |
| primeiro pacote de cada fluxo lento | regras reativas: o switch consulta o controlador a cada fluxo novo | latência do primeiro pacote em relação aos seguintes |
| ping funciona e TCP não, em switch virtual | offload de checksum ou MTU de túnel (VXLAN, Geneve) | `ethtool -k`; `ping -M do -s` com tamanhos maiores |
| política aplicada em um nó e não em outro | controlador não conseguiu programar o switch daquele nó | estado da conexão OpenFlow ou do agente no nó |

## Teste seu entendimento

<details>
<summary>No laboratório, o que aconteceu com o switch depois do <code>del-flows</code>, e por quê?</summary>
<p>Parou de encaminhar qualquer coisa. Num switch OpenFlow, o comportamento vem das regras; sem nenhuma, não há o que fazer com os pacotes. A regra <code>NORMAL</code> que existia era o que fazia ele agir como um switch tradicional.</p>
</details>

<details>
<summary>Um pacote do <code>hA</code> para o <code>hC:80</code> casa com duas regras. Qual vale?</summary>
<p>A de maior prioridade: a de 200, que descarta. A regra de prioridade 10 (IP para 10.1.0.3, saída porta 3) só vale para o que não casou com nada mais prioritário.</p>
</details>

<details>
<summary>Qual a diferença entre SDN e NFV?</summary>
<p>SDN muda quem decide o encaminhamento: um controlador central programa os switches. NFV muda onde as funções de rede rodam: firewall, roteador e balanceador viram software em servidores comuns. Dá para ter um sem o outro, e é comum combinar os dois.</p>
</details>
