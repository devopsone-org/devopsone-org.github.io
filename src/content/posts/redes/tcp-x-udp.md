---
title: "TCP x UDP: confiabilidade x simplicidade"
description: "Diferenças entre TCP e UDP e quando usar cada um."
date: 2026-09-27
updatedDate: 2026-12-01
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos]
related: [redes/http-x-https, redes/dns-sistema-de-nomes-de-dominio]
fontes:
  - { titulo: "Cloudflare: O que é UDP?", url: "https://www.cloudflare.com/pt-br/learning/ddos/glossary/user-datagram-protocol-udp/" }
  - { titulo: "Ilya Grigorik: Building Blocks of TCP (High Performance Browser Networking)", url: "https://hpbn.co/building-blocks-of-tcp/" }
  - { titulo: "Cloudflare Blog: The Road to QUIC", url: "https://blog.cloudflare.com/the-road-to-quic/" }
---

![Comparação animada entre TCP e UDP: início com handshake contra envio direto, entrega com ACK contra sem garantia, ordem garantida contra não garantida, cabeçalho de 20 a 60 bytes contra 8 bytes, controle de congestionamento e usos típicos](./img/tcp-vs-udp.gif)

## Em 30 segundos

- **TCP** entrega tudo, em ordem, e se adapta à rede. O preço é o handshake antes de começar e mais controle durante a conexão.
- **UDP** só empacota e envia. Perda, ordem e ritmo ficam por conta da aplicação.
- A escolha certa depende do que dói mais na aplicação: perder um dado ou esperar por ele.

## TCP (Transmission Control Protocol)

Orientado a conexão, com entrega confiável por confirmação e retransmissão, ordenação de bytes, controle de fluxo, controle de congestionamento e comunicação full-duplex.

### Three-way handshake

![Diagrama de sequência animado entre cliente e servidor: SYN, SYN-ACK e ACK abrem a conexão na primeira ida e volta; o GET vai junto com o ACK e o 200 OK volta na segunda; para fechar, cada lado manda um FIN e confirma o do outro com ACK, e o cliente, que fechou primeiro, fica em TIME_WAIT](./img/tcp-handshake.gif)

O handshake estabelece a conexão e sincroniza os números de sequência antes de qualquer dado trafegar. Isso custa uma ida e volta inteira (1 RTT) antes do primeiro byte útil. Num link com 100 ms de RTT, são 100 ms só para começar, e o TLS por cima ainda soma mais uma ida e volta no TLS 1.3.

O encerramento é independente em cada sentido: cada lado manda o próprio `FIN` e confirma o do outro com `ACK`. Quem fecha primeiro fica em **TIME_WAIT** por alguns instantes (no Linux, 60 s), para que pacotes atrasados da conexão antiga não sejam confundidos com uma nova no mesmo par de portas. Num servidor que abre e fecha milhares de conexões de saída por segundo, esse estado pode esgotar as portas locais, e é um dos motivos para reaproveitar conexões com keep-alive e pools.

Durante a conexão, o TCP também:

- **confirma** o que chegou (ACK) e **retransmite** o que se perdeu;
- **ordena** os segmentos pelo número de sequência;
- faz **controle de fluxo** pela janela anunciada pelo receptor, para não afogar quem recebe;
- faz **controle de congestionamento** (CUBIC, BBR), reduzindo o ritmo quando percebe perda na rede.

Usos típicos: HTTP/1.1 e HTTP/2, SSH, SMTP, bancos de dados, transferência de arquivos.

## UDP (User Datagram Protocol)

Sem conexão, baseado em datagramas independentes, com cabeçalho fixo de 8 bytes (portas de origem e destino, tamanho e checksum). Não garante entrega nem ordem e não retransmite nada.

Usos típicos: DNS na maioria das consultas, VoIP, streaming em tempo real, jogos online, NTP, DHCP e o QUIC. Em comum, eles preferem perder um pacote a esperar pela retransmissão dele: numa chamada de voz, um pedaço de áudio que chega 300 ms atrasado já não serve para nada.

## Comparação rápida

| Aspecto | TCP | UDP |
|---|---|---|
| Conexão | handshake de 3 vias | nenhuma |
| Entrega | confirmada, com retransmissão | sem garantia |
| Ordem | garantida | não garantida |
| Cabeçalho | 20 a 60 bytes | 8 bytes |
| Congestionamento | controlado pelo protocolo | responsabilidade da aplicação |
| Unidade | fluxo contínuo de bytes (stream) | mensagens discretas (datagramas) |

## Portas e sockets

TCP e UDP usam números de porta, mas em espaços separados. A porta 53/TCP e a porta 53/UDP são "endereços" distintos, mesmo compartilhando o número. Aplicações usam **sockets** para se comunicar: o socket TCP é stream, o socket UDP é datagrama.

## QUIC: confiabilidade em cima do UDP

UDP não é sempre mais rápido. Ele tem menos overhead, mas o desempenho real depende da aplicação. O exemplo mais importante hoje é o **QUIC**, base do HTTP/3: ele roda sobre UDP e reimplementa entrega confiável, ordem e controle de congestionamento, com algumas vantagens sobre o TCP:

- junta o handshake de transporte com o do TLS 1.3, e consegue 0-RTT em reconexões;
- uma perda afeta só o stream em que ela aconteceu, sem travar os outros (no HTTP/2 sobre TCP, um segmento perdido segura todos);
- a conexão sobrevive à troca de rede, como sair do Wi-Fi para o 4G.

Ele usa UDP porque mudar o TCP exigiria atualizar o kernel e os equipamentos de rede do mundo inteiro, enquanto o QUIC roda dentro da aplicação.

## Na prática: vendo a diferença no Linux

Liste o que está escutando em cada protocolo. Repare na coluna de estado: TCP tem `LISTEN`; UDP aparece como `UNCONN`, porque não existe conexão.

```console
$ ss -tln | head -3
State   Recv-Q  Send-Q  Local Address:Port  Peer Address:Port
LISTEN  0       4096    127.0.0.53%lo:53         0.0.0.0:*
LISTEN  0       128           0.0.0.0:22         0.0.0.0:*

$ ss -uln | head -2
State   Recv-Q  Send-Q  Local Address:Port  Peer Address:Port
UNCONN  0       0       127.0.0.53%lo:53         0.0.0.0:*
```

O mesmo resolver escuta na 53 nos dois protocolos. Agora teste uma porta fechada com cada um:

```console
$ nc -vz 127.0.0.1 9
nc: connect to 127.0.0.1 port 9 (tcp) failed: Connection refused

$ nc -vzu 127.0.0.1 9
$
```

O TCP responde na hora com `Connection refused`, porque o kernel do destino devolve um RST para o SYN. No UDP não existe handshake para recusar, então o `nc` fica sem resposta conclusiva. Por isso, para testar um serviço UDP, use um cliente do próprio protocolo, como `dig @servidor nome` para DNS.

Se quiser ver o handshake acontecendo, deixe um `tcpdump` rodando e faça uma requisição em outro terminal:

```bash
sudo tcpdump -ni any 'tcp port 80 and tcp[tcpflags] & (tcp-syn|tcp-ack) != 0' -c 3
curl -s http://example.com > /dev/null
```

As três primeiras linhas são o `SYN`, o `SYN, ACK` (`[S.]`) e o `ACK` (`[.]`).

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Connection refused` em TCP | nada escutando na porta, ou firewall enviando RST | `ss -tln` no servidor |
| TCP sem resposta até dar timeout | firewall descartando (DROP) no caminho | `tcpdump` no servidor: o SYN chega? |
| `nc -u` diz "succeeded" e o serviço não funciona | UDP não confirma nada; o teste não prova que alguém escuta | teste com o cliente do protocolo |
| DNS funciona para nomes simples e falha em respostas grandes | firewall liberou 53/UDP mas bloqueou 53/TCP | `dig +tcp nome` |
| chamada de voz picotando | perda ou jitter na rede; o UDP não retransmite | métricas de perda e jitter, `mtr` |

## Teste seu entendimento

<details>
<summary>Por que o DNS usa UDP na maioria das consultas?</summary>
<p>Uma consulta típica cabe num único datagrama de ida e outro de volta. Com UDP, a resposta chega em 1 RTT; com TCP, seria preciso pagar o handshake antes. Se a resposta não vier, o próprio cliente pergunta de novo.</p>
</details>

<details>
<summary>O HTTP/3 roda sobre UDP. Ele perdeu a confiabilidade do TCP?</summary>
<p>Não. O QUIC implementa confirmação, retransmissão, ordem por stream e controle de congestionamento dentro da aplicação, por cima do UDP.</p>
</details>

<details>
<summary>Um teste TCP numa porta devolve <code>Connection refused</code> e outro fica pendurado até o timeout. Qual a diferença?</summary>
<p><code>Connection refused</code> significa que o host respondeu com RST: ele está alcançável e nada escuta na porta. O timeout indica que o pacote foi descartado no caminho, normalmente por um firewall com DROP.</p>
</details>
