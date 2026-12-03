---
title: "Modelo TCP/IP: camadas e protocolos"
description: "O modelo prático de quatro camadas que efetivamente roda por trás da internet."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/modelo-osi-7-camadas]
related: [redes/tcp-x-udp, redes/ipv4-enderecamento-essencial]
fontes:
  - { titulo: "Cloudflare: O que é o TCP/IP?", url: "https://www.cloudflare.com/pt-br/learning/ddos/glossary/tcp-ip/" }
  - { titulo: "RFC 1122: Requirements for Internet Hosts, Communication Layers", url: "https://datatracker.ietf.org/doc/html/rfc1122" }
  - { titulo: "tcpdump: manual", url: "https://www.tcpdump.org/manpages/tcpdump.1.html" }
---

![Camadas animadas de uma requisição capturada com tcpdump: na aplicação, GET / HTTP/1.1 com Host 203.0.113.10; no transporte, TCP da porta 60738 para a 80 com flag SYN; na internet, IP de 192.168.1.10 para 203.0.113.10 com TTL 64; no acesso à rede, um quadro Ethernet do MAC do pc para o MAC do gateway](./img/tcpip-captura-camadas.gif)

## Em 30 segundos

- O modelo TCP/IP tem quatro camadas: **aplicação** (o que o programa diz), **transporte** (portas, TCP ou UDP), **internet** (endereços IP e roteamento) e **acesso à rede** (Ethernet, Wi-Fi).
- Ao enviar, cada camada embrulha os dados da de cima com o próprio cabeçalho. Ao receber, desembrulha na ordem inversa.
- Num caminho com roteadores, a camada de acesso à rede é **refeita a cada salto**, enquanto os endereços IP seguem de ponta a ponta (com exceção do NAT).

## As quatro camadas

```
4. Aplicação      — HTTP/HTTPS, DNS, SMTP, FTP, SSH, DHCP
3. Transporte     — TCP, UDP (usa portas)
2. Internet       — IPv4, IPv6, ICMP (roteamento entre redes)
1. Acesso à Rede  — Ethernet, Wi-Fi (entrega na rede local)
```

O modelo TCP/IP é a base real da internet. É mais enxuto que o OSI, mas cobre as mesmas responsabilidades essenciais.

## OSI x TCP/IP

```
OSI (7 camadas)          TCP/IP (4 camadas)
7. Aplicação    ┐
6. Apresentação ├──→     Aplicação
5. Sessão       ┘
4. Transporte   ──→     Transporte
3. Rede         ──→     Internet
2. Enlace       ┐
1. Física       ┴──→    Acesso à Rede
```

Alguns materiais dividem "Acesso à Rede" em Enlace e Física separadamente. O importante é seguir o modelo explícito indicado no contexto (documentação, curso, discussão técnica), pois não há uma única convenção universal de quantas camadas o TCP/IP "oficialmente" tem.

## Encapsulamento simplificado

```
Dados da Aplicação → Segmento/Datagrama → Pacote IP → Quadro → Bits
```

- **Porta** identifica a aplicação (como o número de um apartamento).
- **IP** identifica o destino na rede (como o endereço do prédio).
- Juntos, entregam os dados ao destino certo.

## Na prática: um curl visto camada por camada

Num laboratório com namespaces de rede do Linux, o `pc` (192.168.1.10) faz um `curl` para um servidor em outra rede (203.0.113.10), passando por dois roteadores. Com `tcpdump -e -v` na interface do `pc`, o primeiro pacote da conexão:

```console
3e:0f:e9:8b:46:27 > ae:b3:86:4f:a5:cb, ethertype IPv4 (0x0800), length 74:
  (tos 0x0, ttl 64, id 10130, offset 0, flags [DF], proto TCP (6), length 60)
  192.168.1.10.60738 > 203.0.113.10.80: Flags [S], seq 417401745, win 64240,
  options [mss 1460,sackOK,TS val 351306297 ecr 0,nop,wscale 10], length 0
```

Lendo de fora para dentro:

| Camada | Campo na captura | Significado |
|---|---|---|
| Acesso à rede | `3e:0f:... > ae:b3:...`, `ethertype IPv4` | quadro do MAC do `pc` para o MAC do **gateway**, carregando IPv4 |
| Internet | `ttl 64`, `proto TCP (6)`, `192.168.1.10 > 203.0.113.10` | pacote IP com o destino final, carregando TCP |
| Transporte | `.60738 > .80`, `Flags [S]` | segmento TCP de uma porta efêmera para a 80, abrindo conexão |
| Aplicação | (vazio no SYN) | o HTTP só vai depois do handshake |

Alguns pacotes depois, já com a conexão aberta, a camada de aplicação aparece:

```console
GET / HTTP/1.1
Host: 203.0.113.10
User-Agent: curl/8.14.1
Accept: */*
```

Repetindo o `curl` e capturando o SYN agora na interface do servidor:

```console
1e:1e:b8:92:63:49 > 16:8a:2d:d2:f6:c6, ethertype IPv4 (0x0800), length 74:
  (tos 0x0, ttl 62, ..., proto TCP (6), length 60)
  198.51.100.2.37208 > 203.0.113.10.80: Flags [S], ...
```

O quadro Ethernet é outro: do MAC do último roteador para o MAC do servidor. O TTL chegou em 62, menos um por roteador. A origem IP virou 198.51.100.2, porque o primeiro roteador faz [[nat-e-pat|NAT]] (a porta 37208 é a dessa segunda conexão). O destino IP e a porta 80 seguem iguais de ponta a ponta. É por isso que, para diagnosticar, ajuda pensar por camada: MAC só importa dentro de cada enlace, IP importa de ponta a ponta, porta importa nas pontas.

## Confusões comuns

- No modelo TCP/IP clássico de 4 camadas, **não existem camadas separadas de Sessão e Apresentação**. Essas funções ficam dentro da camada de Aplicação.
- **DNS está na camada de Aplicação**, não em uma camada inferior. Mesmo resolvendo algo tão "básico" quanto um nome, ele opera como um protocolo de aplicação.
- **TCP é apenas um protocolo da camada de Transporte**: nem todo tráfego usa TCP; DNS, por exemplo, frequentemente usa UDP para consultas simples.

## Quando dá errado

| Sintoma | Camada provável | Como confirmar |
|---|---|---|
| interface sem link, `NO-CARRIER` | acesso à rede | `ip -br link` |
| vizinho `FAILED` no `ip neigh` | acesso à rede (ARP) | `arping` para o gateway |
| `Network unreachable`, `No route to host` | internet | `ip route get <destino>` e traceroute |
| `Connection refused` | transporte: nada escutando na porta | `ss -ltn` no servidor |
| conecta, mas a resposta é `403`, `500` ou certificado inválido | aplicação | `curl -v` |

## Teste seu entendimento

<details>
<summary>Em que camada fica o DNS? E o ICMP?</summary>
<p>DNS é aplicação, mesmo sendo usado por quase todo o resto. ICMP fica na camada internet, ao lado do IP, carregado diretamente dentro dele.</p>
</details>

<details>
<summary>Na captura do laboratório, por que o MAC de destino no <code>pc</code> é o do gateway, e não o do servidor?</summary>
<p>Porque o servidor está em outra rede. O quadro Ethernet só leva o pacote até o próximo salto; o IP de destino é que carrega o endereço final.</p>
</details>

<details>
<summary>O que muda num pacote entre o <code>pc</code> e o servidor, no laboratório?</summary>
<p>Os MACs (quadro novo a cada enlace), o TTL (menos 1 por roteador) e o IP de origem (por causa do NAT). O IP e a porta de destino continuam iguais.</p>
</details>
