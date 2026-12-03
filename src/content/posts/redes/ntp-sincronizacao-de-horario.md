---
title: "NTP: sincronização de horário em redes"
description: "Como funciona a sincronização de horário com NTP e por que relógio errado vira problema de segurança."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos]
related: [redes/snmp-gerenciamento-de-redes, cloud/observabilidade-metricas-logs-traces]
fontes:
  - { titulo: "NTP.br (NIC.br)", url: "https://ntp.br/" }
  - { titulo: "chrony: documentação", url: "https://chrony-project.org/documentation.html" }
  - { titulo: "RFC 5905: Network Time Protocol Version 4", url: "https://datatracker.ietf.org/doc/html/rfc5905" }
---

![Diagrama de sequência animado do NTP: o pedido do cliente sai em T1 e chega ao servidor em T2; a resposta sai do servidor em T3 e chega ao cliente em T4; com os quatro tempos, offset é a média de T2 menos T1 e T3 menos T4, e o atraso é T4 menos T1 menos o tempo que o servidor levou](./img/ntp-quatro-tempos.gif)

## Em 30 segundos

- O **NTP** sincroniza relógios pela rede, em UDP 123. Cada troca carrega **quatro carimbos de tempo**, e com eles o cliente separa o atraso da rede do erro do próprio relógio.
- **Stratum** é a distância até uma referência de tempo (GPS, relógio atômico), não a qualidade do hardware.
- Relógio errado quebra coisas que parecem não ter relação: TLS, Kerberos, tokens JWT, TOTP, ordem de logs, `make` e caches.

## O que é NTP

**Network Time Protocol** sincroniza os relógios dos dispositivos de uma rede. Objetivo: tempo consistente entre todos os sistemas.

```
Fonte de tempo → Servidor NTP → Switch, Servidor, Firewall, Estação (todos com o mesmo instante)
```

## Por que horário correto importa

- Correlação de logs entre sistemas diferentes.
- Auditoria e conformidade.
- Autenticação (Kerberos, tokens dependem de janelas de tempo válidas).
- Validade de certificados.
- Investigação de incidentes.
- Sistemas distribuídos e tarefas agendadas.

```
Exemplo: Firewall registra ataque às 14:03.
Servidor registra o mesmo evento às 14:07, por relógio incorreto.
Resultado: investigação fica confusa e a linha do tempo real do incidente se perde.
```

## Hierarquia por Stratum

```
Stratum 0 → fonte de referência de alta precisão (relógio atômico, GPS) — não consultado diretamente por usuários
Stratum 1 → servidores conectados diretamente à referência
Stratum 2 → sincronizados com servidores Stratum 1
Stratum 3+ → sincronizados com níveis superiores
```

> Stratum menor quer dizer mais perto da referência de tempo, e não hardware "mais potente".

## Offset, delay e jitter

- **Offset**: diferença entre o relógio local e a fonte de tempo, ou seja, quanto o relógio está adiantado ou atrasado.
- **Delay**: tempo de ida e volta da comunicação entre cliente e servidor NTP.
- **Jitter**: variação entre as medições de delay ao longo do tempo, mostrando a estabilidade da rede.

## A conta dos quatro tempos

| Carimbo | Quem marca | Quando |
|---|---|---|
| T1 | cliente | o pedido sai |
| T2 | servidor | o pedido chega |
| T3 | servidor | a resposta sai |
| T4 | cliente | a resposta chega |

```
atraso (delay)  = (T4 − T1) − (T3 − T2)        ida e volta, sem o tempo de processamento do servidor
offset          = ((T2 − T1) + (T3 − T4)) / 2  quanto o relógio local está errado
```

A fórmula do offset supõe que a ida e a volta levam o mesmo tempo. Quando o caminho é assimétrico (upload congestionado, rotas diferentes), o erro máximo é metade da diferença. É por isso que um servidor NTP próximo, na mesma rede, dá mais precisão que um distante.

## Na prática: uma consulta capturada

Num laboratório com namespaces de rede do Linux, um `chronyd` (chrony 4.5) faz papel de servidor em 203.0.113.10, com `local stratum 8` (sem fonte externa, serve o próprio relógio). O cliente consulta sem mexer no relógio, com `chronyd -Q`:

```console
$ chronyd -Q -t 10 "server 203.0.113.10 iburst maxsamples 4"
2026-12-02T19:20:17Z Disabled control of system clock
2026-12-02T19:20:21Z System clock wrong by 0.000004 seconds (ignored)
2026-12-02T19:20:21Z chronyd exiting
```

Quatro microssegundos: cliente e servidor compartilham o mesmo kernel no laboratório, então o resultado esperado era perto de zero. A captura da resposta do servidor (`tcpdump -v udp port 123`):

```console
203.0.113.10.123 > 198.51.100.2.49436: NTPv4, Server, length 48
  Leap indicator:  (0), Stratum 8 (secondary reference), poll 6 (64s), precision -19
  Root Delay: 0.000000, Root dispersion: 0.000000, Reference-ID: 0x7f7f0101
    Reference Timestamp:  4005228015.853722297 (2026-12-02T19:20:15Z)
    Originator Timestamp: 1672068507.660864493 (1952-12-26T15:28:27Z)
    Receive Timestamp:    4005228017.338458078 (2026-12-02T19:20:17Z)
    Transmit Timestamp:   4005228017.338622518 (2026-12-02T19:20:17Z)
```

O *Receive* é o T2 e o *Transmit* é o T3: o servidor levou 164 microssegundos entre receber e responder. O *Originator* devolve o T1 que o cliente mandou, e aqui ele tem uma data de 1952 de propósito: o chrony envia um valor aleatório no lugar do horário real, para não revelar o relógio do cliente e para descartar respostas que não correspondem ao pedido. O cliente guarda o T1 verdadeiro localmente. Os carimbos contam segundos desde 1900, a época do NTP.

## Ajuste gradual x salto

Implementações podem ajustar gradualmente o relógio (correção suave) ou corrigir diretamente (salto), quando a diferença é grande, conforme configuração.

## Porta e UTC

- NTP utiliza **UDP na porta 123**.
- **UTC (Tempo Universal Coordenado)**: referência de tempo usada mundialmente em sistemas. NTP sincroniza a referência de tempo; **fuso horário** define como esse instante é exibido localmente. São conceitos diferentes: sincronizar relógio não é o mesmo que escolher fuso.

## Redundância e segurança

- Usar múltiplas fontes de sincronização ajuda a detectar fontes inconsistentes e aumenta a disponibilidade.
- Historicamente, servidores NTP mal configurados já foram usados em ataques de amplificação DDoS (reflexão). Manter servidores atualizados e filtrados é uma prática de segurança relevante.

Stratum 0 não é um servidor consultado pelos clientes; é a fonte de referência (GPS, relógio atômico). Na nuvem, cada provedor oferece um serviço de tempo local (169.254.169.123 na AWS, `metadata.google.internal` no GCP), mais preciso que servidores na internet.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `certificate is not yet valid` ou `expired` em tudo | relógio da máquina muito errado | `timedatectl` e `chronyc tracking` |
| login Kerberos ou TOTP falhando | diferença maior que a tolerância (5 min no Kerberos) | compare o horário com o do servidor de autenticação |
| logs de sistemas diferentes fora de ordem | servidores sem NTP, ou com fontes diferentes | `chronyc sources -v` em cada um |
| `System clock synchronized: no` | UDP 123 bloqueado na saída | `tcpdump udp port 123` |
| relógio pula para trás e um job roda duas vezes | correção por salto (*step*) | log do chrony; prefira *slew* depois do boot (`makestep` só no início) |

## Teste seu entendimento

<details>
<summary>Para que servem os quatro carimbos de tempo?</summary>
<p>Para separar o tempo gasto na rede do erro do relógio. Com T1 a T4, o cliente calcula o atraso de ida e volta e o offset, assumindo que ida e volta levam o mesmo tempo.</p>
</details>

<details>
<summary>Um servidor stratum 2 é pior que um stratum 1?</summary>
<p>Não necessariamente. Stratum é só a distância até a referência. Um stratum 2 na mesma rede pode dar mais precisão que um stratum 1 do outro lado do mundo, por causa do atraso e da assimetria do caminho.</p>
</details>

<details>
<summary>Por que o Originator Timestamp da captura mostra uma data de 1952?</summary>
<p>Porque o chrony manda um valor aleatório no lugar do T1 real. O servidor só o devolve, e o cliente usa o T1 guardado localmente. Isso evita expor o relógio do cliente e ajuda a descartar respostas forjadas.</p>
</details>
