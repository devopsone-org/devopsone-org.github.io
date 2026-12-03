---
title: "Modelo OSI: as 7 camadas de comunicação"
description: "O modelo de referência que organiza toda a pilha de protocolos de rede em responsabilidades bem definidas."
date: 2026-09-27
updatedDate: 2026-12-01
prerequisites: [redes/redes-fundamentos-topologias-e-tipos]
related: [redes/modelo-tcpip-camadas-e-protocolos, redes/tcp-x-udp, linux/linux-networking-troubleshooting]
fontes:
  - { titulo: "Cloudflare: O que é o modelo OSI?", url: "https://www.cloudflare.com/pt-br/learning/ddos/glossary/open-systems-interconnection-model-osi/" }
  - { titulo: "Wikipedia: Modelo OSI", url: "https://pt.wikipedia.org/wiki/Modelo_OSI" }
---

![Pilha animada das 7 camadas do modelo OSI montando-se de baixo para cima, com um destaque que desce da Aplicação até a Física; cada camada mostra o que acrescenta, como portas e segmento na Transporte, IP e pacote na Rede, MAC e quadro no Enlace](./img/osi-encapsulamento.gif)

## Em 30 segundos

- O OSI divide a comunicação em 7 responsabilidades. Nenhum protocolo real segue o modelo à risca, mas ele é a linguagem comum para dizer onde está um problema.
- Ao enviar, o dado **desce** as camadas e ganha um cabeçalho em cada uma. Ao receber, **sobe** e perde esses cabeçalhos.
- Quem trabalha com infraestrutura fala "problema de L2", "balanceador L4" e "WAF L7" o tempo todo. É isso que o modelo resolve.

## As sete camadas

| # | Camada | Responsabilidade | Unidade (PDU) | Exemplos |
|---|---|---|---|---|
| 7 | Aplicação | o que o usuário e o programa usam | dados | HTTP, DNS, SMTP, SSH |
| 6 | Apresentação | formato, codificação, criptografia | dados | TLS, JSON, UTF-8 |
| 5 | Sessão | abrir, manter e encerrar o diálogo | dados | sessões RPC, NetBIOS |
| 4 | Transporte | portas, fim a fim, confiabilidade | segmento (TCP) / datagrama (UDP) | TCP, UDP, QUIC |
| 3 | Rede | endereço lógico e roteamento | pacote | IPv4, IPv6, ICMP |
| 2 | Enlace | entrega no mesmo link, endereço físico | quadro | Ethernet, Wi-Fi (802.11), VLAN |
| 1 | Física | bits como sinal no meio | bit | cabo, fibra, rádio |

## Encapsulamento e desencapsulamento

Ao descer as camadas na origem, os dados recebem cabeçalhos (e, no enlace, também um trailer, o FCS de verificação de erro):

```
[ dados HTTP ]                                         camada 7
[ cab. TCP | dados HTTP ]                              segmento, camada 4
[ cab. IP | cab. TCP | dados HTTP ]                    pacote, camada 3
[ cab. Ethernet | cab. IP | cab. TCP | dados | FCS ]   quadro, camada 2
0110100101...                                          bits, camada 1
```

No destino, o processo é o inverso: cada camada lê o seu cabeçalho, decide o que fazer e entrega o resto para a camada de cima. O switch abre o quadro até o cabeçalho Ethernet; o roteador vai até o cabeçalho IP; o balanceador L7 abre tudo até o HTTP.

Um detalhe que pega muita gente: os endereços IP de origem e destino ficam iguais durante o caminho inteiro (sem NAT), mas os endereços MAC mudam a cada salto, porque o quadro só vale dentro de um link.

## Dispositivos e serviços por camada

| Camada | Equipamento | No mundo cloud e Kubernetes |
|---|---|---|
| 1 | hub, repetidor, transceptor | a infraestrutura física do provedor |
| 2 | switch, bridge | bridge `cni0`, `docker0`, VLAN |
| 3 | roteador, firewall de pacote | route table da VPC, NetworkPolicy, security group |
| 4 | balanceador L4 | Service do Kubernetes, NLB da AWS |
| 7 | proxy reverso, WAF, API gateway | Ingress, ALB, service mesh |

## Na prática: cada camada no seu próprio terminal

Dá para enxergar quase toda a pilha com comandos que já estão instalados. Os IPs e endereços MAC abaixo são de documentação.

**Camadas 7 e 6**: o `curl -v` mostra o TLS sendo negociado e o HTTP indo e voltando:

```console
$ curl -sv https://example.com -o /dev/null 2>&1 | grep -E '^\* (Connected|SSL)|^> GET|^< HTTP'
* Connected to example.com (203.0.113.10) port 443
* SSL connection using TLSv1.3 / TLS_AES_256_GCM_SHA384 / X25519 / id-ecPublicKey
> GET / HTTP/2
< HTTP/2 200
```

**Camada 4**: as conexões TCP abertas, com portas de origem e destino:

```console
$ ss -tn state established '( dport = :443 )'
Recv-Q  Send-Q  Local Address:Port    Peer Address:Port
0       0        192.0.2.15:51824    203.0.113.10:443
```

**Camada 3**: qual rota e qual IP de origem o kernel usaria para chegar a um destino:

```console
$ ip route get 1.1.1.1
1.1.1.1 via 192.0.2.1 dev eth0 src 192.0.2.15 uid 1000
```

**Camada 2**: o MAC do gateway, aprendido via ARP. É para esse MAC que o quadro vai, mesmo quando o IP de destino está do outro lado do mundo:

```console
$ ip neigh
192.0.2.1 dev eth0 lladdr 00:00:5e:00:53:01 REACHABLE
```

**Camada 1**: contadores de erro da interface. Erros e quedas aqui costumam significar cabo, conector ou sinal ruim:

```console
$ ip -s link show eth0
    RX:  bytes packets errors dropped  missed   mcast
    ...
```

Se quiser ver todas as camadas de um mesmo pacote, capture com `sudo tcpdump -i any -w captura.pcap port 443` e abra o arquivo no Wireshark: cada camada aparece como um bloco expansível.

## Quando dá errado: em que camada está o problema?

| Sintoma | Camada provável | Primeiro comando |
|---|---|---|
| interface `DOWN`, sem link | 1 | `ip -br link`, `ethtool eth0` |
| `ip neigh` com `FAILED` para o gateway | 2 | VLAN, porta do switch, cabo |
| `Network is unreachable` | 3 | `ip route` |
| `Connection refused` ou timeout numa porta | 4 | `ss -tln` no servidor, firewall |
| erro de certificado | 6 | `openssl s_client -connect host:443` |
| `HTTP 502` ou `404` | 7 | logs da aplicação e do proxy |

## Confusões comuns

- **HTTP pertence à camada de Aplicação**, não à de Transporte.
- **TCP pertence à camada de Transporte**, não à de Aplicação.
- **Roteamento está associado à camada de Rede**, não à de Enlace.
- **TLS** é ensinado na camada 6, mas na prática roda entre a 4 e a 7, e muita gente o chama de L7. Em material de referência, costuma aparecer na Apresentação.

O OSI é um modelo de referência com sete camadas; o [[modelo-tcpip-camadas-e-protocolos|TCP/IP]] resume isso em quatro, que são as que de fato existem nos sistemas operacionais. O OSI serve para pensar em responsabilidades, e não como implementação literal.

## Teste seu entendimento

<details>
<summary>Um pacote sai do seu notebook para um servidor em outro país. Quais endereços mudam no caminho?</summary>
<p>Os MAC de origem e destino mudam a cada salto, porque cada link tem o seu quadro. Os IPs ficam iguais de ponta a ponta, a não ser que algum equipamento no caminho faça NAT.</p>
</details>

<details>
<summary>Um balanceador "L4" consegue mandar <code>/api</code> para um servidor e <code>/</code> para outro?</summary>
<p>Não. Em L4 ele enxerga só IPs e portas. O path faz parte do HTTP, na camada 7, então essa decisão exige um balanceador ou proxy L7.</p>
</details>

<details>
<summary>O <code>ip neigh</code> mostra o gateway como <code>FAILED</code>. Em que camada você começa a investigar?</summary>
<p>Na camada 2, com a camada 1 logo abaixo. O ARP não conseguiu o MAC do gateway, então nem o primeiro salto funciona: confira VLAN, porta do switch, cabo ou associação do Wi-Fi.</p>
</details>
