---
title: "SNMP: gerenciamento e monitoramento de redes"
description: "Como um sistema central consulta e recebe alertas de centenas de dispositivos de rede diferentes."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos]
related: [redes/ntp-sincronizacao-de-horario, cloud/observabilidade-metricas-logs-traces]
fontes:
  - { titulo: "Net-SNMP: Tutorials", url: "http://www.net-snmp.org/wiki/index.php/Tutorials" }
  - { titulo: "Wikipedia: Simple Network Management Protocol", url: "https://en.wikipedia.org/wiki/Simple_Network_Management_Protocol" }
  - { titulo: "Prometheus: snmp_exporter", url: "https://github.com/prometheus/snmp_exporter" }
---

![Diagrama de sequência animado entre o NMS e o agente SNMP: um GET na porta UDP 161 com a community lab-ro em texto claro, a resposta srv, um GET SNMPv3 cifrado com a resposta cifrada, e por fim uma trap linkDown enviada pelo agente para a porta 162](./img/snmp-get-trap.gif)

## Em 30 segundos

- No SNMP, o **gerente** (NMS) consulta o **agente** que roda no equipamento, na porta **UDP 161**. Cada métrica é um **OID**, organizado na MIB.
- O agente também avisa por conta própria, com **traps** para a porta **UDP 162** do gerente.
- **v2c** autentica com uma *community* em texto claro. **v3** tem usuário, autenticação e criptografia, e é o que se deve usar.

## O que é SNMP

**Simple Network Management Protocol** é usado para consultar o estado de equipamentos, coletar métricas, receber alertas, e (quando permitido) alterar parâmetros, apoiando o monitoramento de infraestrutura de rede.

## Arquitetura

```
NMS (Manager) ⇄ Roteador, Switch, Servidor, Impressora (cada um rodando um Agent)
```

- **Manager/NMS (Network Management System)**: o sistema que realiza consultas e recebe notificações.
- **Agent**: software/processo no equipamento gerenciado que fornece informações via SNMP.
- **MIB (Management Information Base)**: estrutura lógica que organiza os objetos gerenciáveis (utilização de interface, erros, status, uptime, tráfego).
- **OID (Object Identifier)**: identificador hierárquico de um objeto específico dentro da MIB.

## Operações SNMP

- **GET**: consulta o valor de um objeto.
- **GETNEXT**: retorna o próximo objeto da MIB.
- **GETBULK**: obtém múltiplos valores de forma eficiente.
- **SET**: altera o valor de um objeto, quando permitido.
- **RESPONSE**: resposta enviada pelo agente com o resultado.
- **TRAP**: notificação assíncrona do agente para o gerente, sem que o gerente tenha perguntado antes.
- **INFORM**: notificação com confirmação (requer resposta de recebimento).

```
Manager --GET--> Agent
Manager <--RESPONSE-- Agent
Agent   --TRAP--> Manager
```

## Portas

- **UDP 161**: consultas e operações normais no agente.
- **UDP 162**: traps/informs recebidos pelo gerenciador.

> A trap é enviada **pelo agente ao gerente**, sem o gerente pedir. É o fluxo contrário do GET/RESPONSE, e costuma confundir.

## Na prática: consultando um agente com net-snmp

No laboratório, o servidor `srv` (203.0.113.10) roda o `snmpd` com uma community de leitura restrita à rede interna e um usuário v3:

```
rocommunity lab-ro 192.168.0.0/16
createUser monitor SHA SenhaAuth-Lab-1 AES SenhaPriv-Lab-1
rouser monitor priv
```

Do `pc`, algumas consultas:

```console
$ snmpget -v2c -c lab-ro 203.0.113.10 SNMPv2-MIB::sysName.0 SNMPv2-MIB::sysUpTime.0 SNMPv2-MIB::sysDescr.0
SNMPv2-MIB::sysName.0 = STRING: srv
DISMAN-EVENT-MIB::sysUpTimeInstance = Timeticks: (107) 0:00:01.07
SNMPv2-MIB::sysDescr.0 = STRING: Linux srv (laboratorio)
$ snmpwalk -v2c -c lab-ro 203.0.113.10 IF-MIB::ifDescr
IF-MIB::ifDescr.1 = STRING: lo
IF-MIB::ifDescr.2 = STRING: eth0
$ snmpget -v2c -c lab-ro -On 203.0.113.10 IF-MIB::ifHCInOctets.2
.1.3.6.1.2.1.31.1.1.1.6.2 = Counter64: 70806298
$ snmpget -v2c -c chute -t1 -r0 203.0.113.10 SNMPv2-MIB::sysName.0
Timeout: No Response from 203.0.113.10.
```

O `snmpwalk` percorre uma subárvore com GETNEXT e descobre que a `eth0` é a interface de índice 2. O `-On` mostra o OID numérico por trás do nome. Com a community errada, o agente simplesmente não responde, e a ferramenta não tem como diferenciar isso de um agente desligado.

O `ifHCInOctets` é um **contador**: só cresce. Para virar taxa, o gerente lê duas vezes e divide pela diferença de tempo. Durante um `iperf3` a 20 Mbit/s, duas leituras com 10 segundos de intervalo:

```console
a=70806298  b=98636943
(b - a) × 8 / 10 s = 22 Mbit/s
```

O contador inclui os cabeçalhos dos pacotes, por isso passa um pouco do que o iperf3 informa. Zabbix, LibreNMS e o `snmp_exporter` do Prometheus fazem exatamente essa conta, a cada ciclo de polling.

### O que passa pela rede

Uma captura no roteador durante um GET v2c:

```console
# tcpdump -nvi wan0 udp port 161
192.168.10.10.50461 > 203.0.113.10.161:  { SNMPv2c C="lab-ro" { GetRequest(28) R=172980789  .1.3.6.1.2.1.1.5.0 } }
203.0.113.10.161 > 192.168.10.10.50461:  { SNMPv2c C="lab-ro" { GetResponse(31) R=172980789  .1.3.6.1.2.1.1.5.0="srv" } }
```

A community aparece inteira, nos dois sentidos. Agora a mesma consulta com v3 em modo `authPriv`:

```console
$ snmpget -v3 -l authPriv -u monitor -a SHA -A SenhaAuth-Lab-1 -x AES -X SenhaPriv-Lab-1 \
    203.0.113.10 SNMPv2-MIB::sysName.0
SNMPv2-MIB::sysName.0 = STRING: srv
# tcpdump -nvi wan0 udp port 161             (trecho)
{ SNMPv3 { F=apr } { USM B=1 T=34 U="monitor" } { ScopedPDU [!scoped PDU]62_e2_47_52_76_f3_62_fd_...
```

Só o nome do usuário fica visível; o OID e o valor vão cifrados. Com a senha de autenticação errada, o agente recusa: `Authentication failure (incorrect password, community or key)`.

### Uma trap

O gerente (o `pc`) roda o `snmptrapd` na porta 162, e o `srv` envia uma trap de queda de interface:

```console
$ snmptrap -v2c -c lab-trap 192.168.10.10 "" IF-MIB::linkDown \
    IF-MIB::ifIndex.2 i 2 IF-MIB::ifDescr.2 s eth0
# no log do snmptrapd (resumido):
203.0.113.10 [UDP: [203.0.113.10]:52997->[192.168.10.10]:162]:
  SNMPv2-MIB::snmpTrapOID.0 = OID: IF-MIB::linkDown  IF-MIB::ifIndex.2 = INTEGER: 2  IF-MIB::ifDescr.2 = STRING: eth0
```

Ninguém perguntou nada: o agente iniciou a conversa. Como é UDP e a trap não tem confirmação, ela pode se perder; por isso o polling continua existindo mesmo com traps configuradas. O INFORM resolve isso pedindo confirmação ao gerente.

## Versões

- **SNMPv1**: versão inicial, segurança limitada.
- **SNMPv2c**: melhorias de desempenho e operações, ainda usa community string.
- **SNMPv3**: adiciona autenticação, integridade e privacidade (criptografia). É a versão recomendada para ambientes que levam segurança a sério.

**Community string** é a informação de acesso compartilhada usada nas versões tradicionais (v1/v2c). Não é uma proteção forte, só um segredo compartilhado simples (read-only ou read-write).

## Polling x Trap

- **Polling**: o gerente pergunta periodicamente.
- **Trap**: o agente avisa quando um evento ocorre, sem esperar ser perguntado.

## Monitoramento típico

CPU, memória, disponibilidade, temperatura, tráfego, erros de interface.

SNMP e Syslog são coisas diferentes. O SNMP gerencia objetos e métricas de forma estruturada (MIB/OID); o Syslog registra e envia mensagens de log em formato mais livre. Os dois costumam conviver na mesma estratégia de monitoramento.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Timeout: No Response` | community errada, IP do gerente fora da ACL do agente, ou UDP 161 bloqueado | `tcpdump udp port 161` no agente: o pedido chega? |
| v3 responde `Authentication failure` | senha, algoritmo (SHA/MD5) ou usuário errados | teste com `snmpget -v3` à mão, com os mesmos parâmetros do NMS |
| gráfico de tráfego com picos absurdos ou "dente de serra" | contador de 32 bits (`ifInOctets`) dando a volta em links rápidos | use os de 64 bits (`ifHCInOctets`), que exigem v2c ou v3 |
| gráficos trocam de interface depois de um reboot | `ifIndex` mudou de número | procure a interface pelo `ifDescr`/`ifName`, não pelo índice |
| traps nunca chegam ao NMS | destino de trap errado no equipamento, ou UDP 162 bloqueado | `tcpdump udp port 162` no gerente |

## Teste seu entendimento

<details>
<summary>Em que sentido e em que porta trafega uma trap?</summary>
<p>Do agente para o gerente, na porta UDP 162 do gerente. É o contrário do GET, que vai do gerente para a porta UDP 161 do agente.</p>
</details>

<details>
<summary>Como transformar o valor de <code>ifHCInOctets</code> em Mbit/s?</summary>
<p>Lendo o contador duas vezes, subtraindo, multiplicando por 8 (bytes para bits) e dividindo pelo intervalo em segundos. No laboratório, 27.830.645 bytes em 10 s deram cerca de 22 Mbit/s.</p>
</details>

<details>
<summary>Por que trocar v2c por v3, se a community já funciona como senha?</summary>
<p>Porque a community trafega em texto claro em toda consulta, como mostrou a captura. Qualquer um no caminho a copia. O v3 autentica cada mensagem e cifra o conteúdo; numa captura só aparece o nome do usuário.</p>
</details>
