---
title: "QoS: priorização e qualidade de serviço"
description: "Como o QoS decide qual tráfego passa primeiro quando o enlace está congestionado."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos]
related: [redes/mpls-multiprotocol-label-switching]
fontes:
  - { titulo: "Bufferbloat.net: Bufferbloat", url: "https://www.bufferbloat.net/projects/bloat/wiki/Introduction/" }
  - { titulo: "Linux Advanced Routing & Traffic Control HOWTO", url: "https://lartc.org/howto/" }
  - { titulo: "RFC 8290: The Flow Queue CoDel Packet Scheduler", url: "https://datatracker.ietf.org/doc/html/rfc8290" }
---

![Comparação animada de três filas num link de 10 Mbit/s saturado por upload: com FIFO o ping vai de 0,1 ms para 1.303 ms; com uma classe de prioridade para pacotes marcados com DSCP EF, o ping marcado fica em 0,1 ms; com fq_codel, todos os fluxos ficam em torno de 3 ms; a vazão do upload é de 9,5 Mbit/s nos três casos](./img/qos-fila-prioridade.gif)

## Em 30 segundos

- QoS só faz diferença quando há **fila**, ou seja, quando o link está congestionado. Com folga, todo pacote sai na hora.
- O caminho é **classificar** o tráfego, **marcar** (DSCP no cabeçalho IP) e dar a cada classe uma **fila** com regras próprias de prioridade e banda.
- Fila grande demais também é problema: o atraso cresce sem perda nenhuma (*bufferbloat*). Filas com AQM, como **fq_codel**, mantêm a latência baixa para todos.

## Por que QoS existe

Cada aplicação tem necessidades diferentes: voz é sensível a atraso e jitter, vídeo exige largura de banda e estabilidade, backup consome muito tráfego mas tolera atraso maior. **QoS** organiza e trata diferentes tráfegos conforme essa necessidade, especialmente sob congestão.

```
Enlace congestionado → QoS → fluxo priorizado e organizado
1. Voz primeiro
2. Aplicação crítica
3. Web
4. Backup
```

## Quatro indicadores essenciais

- **Bandwidth**: capacidade disponível para transmissão.
- **Latency**: tempo de entrega.
- **Jitter**: variação da latência.
- **Packet Loss**: percentual/quantidade de pacotes perdidos.

## Classificação e marcação

- **Classificação**: identifica o tráfego pelo que ele é (IP de origem/destino, porta, protocolo, aplicação, marcações existentes).
- **Marking**: atribui um indicador de classe/prioridade ao pacote. O exemplo mais comum é o **DSCP** no cabeçalho IP, ajudando dispositivos a reconhecer a prioridade esperada.

## Queueing (filas)

Sob congestão, pacotes aguardam em filas.

- **FIFO**: ordem de chegada, sem distinção de prioridade.
- **Priority Queue**: prioriza classes altas.
- **Weighted Queueing**: distribui largura de banda por pesos.

Prioridade absoluta deve ser controlada para evitar **starvation** de outras classes de menor prioridade.

## Shaping x Policing

- **Shaping**: suaviza o tráfego excedente, armazenando temporariamente (buffer/fila) para respeitar uma taxa.
- **Policing**: aplica um limite e, geralmente, descarta ou remarca o tráfego que excede a política.

> Shaping e policing não são a mesma coisa. O shaping costuma enfileirar o excedente; o policing descarta ou remarca na hora.

## Na prática: bufferbloat e prioridade com tc

No Linux, o `tc` configura as filas de saída de cada interface. No laboratório, a saída `wan0` do roteador `r1` foi limitada a 10 Mbit/s com HTB, usando uma fila FIFO de 1.000 pacotes. Do `pc`, um `ping` para o servidor do outro lado, primeiro com o link ocioso e depois durante um upload com `iperf3`:

```console
# tc qdisc add dev wan0 root handle 1: htb default 20
# tc class add dev wan0 parent 1: classid 1:1 htb rate 10mbit
# tc class add dev wan0 parent 1:1 classid 1:20 htb rate 10mbit
# tc qdisc add dev wan0 parent 1:20 handle 20: pfifo limit 1000

$ ping -c5 -q 203.0.113.10                     # ocioso
rtt min/avg/max/mdev = 0.070/0.116/0.177/0.035 ms
$ ping -c10 -q 203.0.113.10                    # durante o iperf3
rtt min/avg/max/mdev = 1248.074/1303.289/1387.484/48.941 ms, pipe 5
```

De 0,1 ms para 1,3 segundo, sem perder um pacote. O TCP do upload enche a fila de 1.000 pacotes, e o ping entra no fim dela: cada pacote espera a fila inteira esvaziar a 10 Mbit/s. Numa chamada de vídeo, isso é a imagem congelando enquanto alguém sobe um arquivo.

Primeira solução: uma classe prioritária para tráfego marcado com DSCP EF (46, o valor padrão para voz), que no byte de TOS aparece como `0xb8`:

```console
# tc class add dev wan0 parent 1:1 classid 1:10 htb rate 2mbit ceil 10mbit prio 0
# tc class change dev wan0 parent 1:1 classid 1:20 htb rate 8mbit ceil 10mbit prio 1
# tc filter add dev wan0 parent 1: protocol ip prio 1 u32 \
    match ip dsfield 0xb8 0xfc flowid 1:10

$ ping -c10 -q 203.0.113.10                    # comum, durante o upload
rtt min/avg/max/mdev = 1246.724/1306.855/1391.486/50.278 ms, pipe 5
$ ping -c10 -q -Q 0xb8 203.0.113.10            # marcado EF
rtt min/avg/max/mdev = 0.063/0.095/0.134/0.023 ms
```

O pacote marcado fura a fila; o comum continua esperando. Aqui aparecem os três passos: o `ping -Q` marca, o filtro `u32` classifica pelo DSCP e a classe `prio 0` enfileira à parte. O `ceil 10mbit` deixa cada classe usar a banda inteira quando a outra está ociosa, e as taxas garantidas (2 e 8 Mbit/s) evitam que a prioridade sufoque o resto.

Segunda solução, sem marcar nada: trocar a FIFO da classe comum por **fq_codel**, que separa os fluxos e descarta pacotes quando um deles fica tempo demais na fila:

```console
# tc qdisc del dev wan0 parent 1:20 handle 20:
# tc qdisc add dev wan0 parent 1:20 handle 21: fq_codel
$ ping -c10 -q 203.0.113.10                    # comum, durante o upload
rtt min/avg/max/mdev = 0.182/3.229/5.331/1.993 ms
# tc -s qdisc show dev wan0
qdisc fq_codel 21: parent 1:20 limit 10240p flows 1024 quantum 1514 target 5ms interval 100ms ...
 Sent 15015856 bytes 9945 pkt (dropped 129, overlimits 0 requeues 0)
```

O upload continuou em 9,5 Mbit/s nos três cenários. O fq_codel descartou 129 pacotes do upload, de propósito, para o TCP perceber o congestionamento e reduzir a janela, em vez de lotar a fila. É o padrão em muitas distribuições Linux e o que os roteadores domésticos com "SQM" usam.

## Conceitos complementares

- **QoS não cria banda**: apenas gerencia os recursos existentes de forma mais inteligente. Ele prioriza, não aumenta a capacidade.
- **Best Effort**: tratamento tradicional, sem garantias especiais. Pacotes competem na fila sem priorização.
- **IntServ x DiffServ**: IntServ reserva recursos fim a fim por fluxo (garantia forte, pouco escalável); DiffServ usa classes e marcações por salto, o que escala melhor e é o mais usado na prática.
- **SLA**: pode definir metas de disponibilidade, latência, perda de pacotes e desempenho geral que o QoS ajuda a cumprir.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| chamadas travam sempre que alguém faz upload ou backup | bufferbloat: fila FIFO grande no gargalo | ping durante um teste de velocidade; RTT sobe de dezenas para centenas de ms |
| política de QoS configurada e nada muda | a fila se forma em outro equipamento (o modem do provedor, por exemplo) | shape um pouco abaixo da banda contratada, para a fila ficar no seu equipamento |
| marcação DSCP some no caminho | equipamento ou provedor zerando o campo | captura nas duas pontas (`tcpdump -v` mostra o `tos`) |
| classe de baixa prioridade nunca anda | prioridade estrita sem limite: *starvation* | contadores por classe (`tc -s class show`) |
| perda de pacotes alta sem link cheio | policing cortando rajadas acima da taxa | contadores de drop do policer; troque por shaping |

## Teste seu entendimento

<details>
<summary>QoS melhora um link que não está congestionado?</summary>
<p>Praticamente não. Se não há fila, todo pacote sai assim que chega, e não há o que priorizar. QoS só decide quem espera quando há mais tráfego do que capacidade.</p>
</details>

<details>
<summary>No laboratório, o ping subiu para 1,3 s sem nenhuma perda. Por que isso é pior para voz do que perder alguns pacotes?</summary>
<p>Porque voz em tempo real não pode esperar: um pacote que chega 1,3 s depois é inútil. Codecs de voz toleram perder alguns pacotes, mas não um atraso desses. Uma fila menor, ou com AQM, troca atraso por um pouco de perda, que o TCP do tráfego de volume usa como sinal para desacelerar.</p>
</details>

<details>
<summary>Qual a diferença prática entre shaping e policing?</summary>
<p>O shaping segura o excedente numa fila e manda depois, suavizando o tráfego, ao custo de algum atraso. O policing descarta (ou remarca) o que passa da taxa na hora, sem fila. Provedores costumam aplicar policing na entrada; você aplica shaping na saída para chegar até ele já dentro da taxa.</p>
</details>
