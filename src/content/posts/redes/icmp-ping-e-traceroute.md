---
title: "ICMP, Ping e Traceroute"
description: "Como funcionam o ICMP, o ping e o traceroute, e o que um ping sem resposta realmente indica."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ipv4-enderecamento-essencial]
related: [linux/linux-networking-troubleshooting, redes/roteamento-ip-estatico-e-dinamico]
fontes:
  - { titulo: "Cloudflare: O que é o ICMP?", url: "https://www.cloudflare.com/pt-br/learning/ddos/glossary/internet-control-message-protocol-icmp/" }
  - { titulo: "RFC 792: Internet Control Message Protocol", url: "https://datatracker.ietf.org/doc/html/rfc792" }
  - { titulo: "Wikipedia: Traceroute", url: "https://en.wikipedia.org/wiki/Traceroute" }
---

![Diagrama de sequência animado do traceroute entre pc, r1, r2 e srv: com TTL 1 o pacote morre em r1, que responde Time exceeded; com TTL 2 morre em r2; com TTL 3 chega ao srv, que responde](./img/icmp-ttl-traceroute.gif)

## Em 30 segundos

- **ICMP** é o protocolo de controle do IP: carrega diagnósticos e avisos de erro, como "destino inalcançável" e "TTL expirou".
- O **ping** manda Echo Request e espera Echo Reply. O **traceroute** manda pacotes com TTL 1, 2, 3... e coleta os avisos de cada roteador que descarta o pacote.
- Ping sem resposta não prova que o host caiu: firewalls descartam ICMP com frequência. Teste a porta da aplicação antes de concluir.

## O que é ICMP

O **Internet Control Message Protocol** viaja dentro do IP, mas não transporta dados de aplicação. Ele existe para sinalizar condições da rede.

| Mensagem (tipo) | Quando aparece |
|---|---|
| Echo Request / Reply (8 / 0) | ping |
| Destination Unreachable (3) | sem rota, porta fechada (UDP), proibido por política, fragmentação necessária |
| Time Exceeded (11) | o TTL chegou a zero no caminho |
| Redirect (5) | o roteador indica um gateway melhor na mesma rede |

## Ping

```
Origem → ICMP Echo Request → Destino
Origem ← ICMP Echo Reply   ← Destino
```

Mede alcance, tempo de ida e volta (**RTT**) e **perda de pacotes**. O `-t` define o TTL de saída, o `-c` a quantidade e o `-W` quanto esperar cada resposta.

## TTL e traceroute

Cada roteador decrementa o **TTL** (Time To Live) do pacote. Quando chega a zero, o pacote é descartado e o roteador avisa a origem com um ICMP Time Exceeded. O campo existe para matar pacotes presos em loops de roteamento. O traceroute usa esse comportamento de propósito: manda o primeiro pacote com TTL 1, o segundo com TTL 2, e assim por diante, anotando quem respondeu.

No Linux, o `traceroute` manda UDP para portas altas por padrão; `-I` usa ICMP Echo e `-T` usa TCP SYN. O `tracert` do Windows usa ICMP.

## Na prática: TTL, firewall e MTU

O laboratório usa namespaces de rede do Linux dentro de um container: `pc` na LAN 192.168.1.0/24, `r1` como roteador de borda (IP público 198.51.100.2, com NAT), `r2` como roteador do provedor e `srv` em 203.0.113.10. Os endereços são das faixas reservadas para documentação.

```console
$ ping -c 3 203.0.113.10
3 packets transmitted, 3 received, 0% packet loss, time 2044ms
rtt min/avg/max/mdev = 0.129/0.139/0.147/0.007 ms

$ ping -c 1 -t 1 203.0.113.10
From 192.168.1.1 icmp_seq=1 Time to live exceeded
$ ping -c 1 -t 2 203.0.113.10
From 198.51.100.1 icmp_seq=1 Time to live exceeded

$ traceroute -n -q 1 -w 1 203.0.113.10
traceroute to 203.0.113.10 (203.0.113.10), 30 hops max, 60 byte packets
 1  192.168.1.1  0.065 ms
 2  198.51.100.1  0.074 ms
 3  203.0.113.10  0.117 ms
```

O `ping -t` é o traceroute feito à mão: com TTL 1, quem responde é o primeiro roteador; com TTL 2, o segundo.

**Firewall descartando ICMP.** No `srv`, uma regra que descarta todo ICMP de entrada:

```console
$ iptables -A INPUT -p icmp -j DROP        # no srv
$ ping -c 2 -W 1 203.0.113.10
2 packets transmitted, 0 received, 100% packet loss, time 1053ms
$ curl -s http://203.0.113.10/
ola-do-srv
```

O ping diz que o host "caiu"; o serviço está no ar. Agora descartando UDP em vez de ICMP:

```console
$ traceroute -n -q 1 -w 1 -m 5 203.0.113.10
 1  192.168.1.1  0.583 ms
 2  198.51.100.1  0.458 ms
 3  *
 4  *
 5  *
$ traceroute -n -T -p 80 -q 1 -w 1 203.0.113.10
 ...
 2  198.51.100.1  0.093 ms
 3  203.0.113.10  0.089 ms
```

As estrelas não são um roteador quebrado: é o destino descartando as sondas UDP. Com `-T -p 80`, as sondas são TCP para a porta do serviço, que o firewall permite.

**Path MTU Discovery.** O link entre `r2` e `srv` com MTU 1400 e um ping de 1472 bytes de dados (1500 com cabeçalhos) com o bit "não fragmentar":

```console
$ ping -c 1 -M do -s 1472 203.0.113.10
From 198.51.100.1 icmp_seq=1 Frag needed and DF set (mtu = 1400)
$ ping -c 1 -M do -s 1472 203.0.113.10
ping: local error: message too long, mtu=1400
$ ip route get 203.0.113.10
203.0.113.10 via 192.168.1.1 dev eth0 src 192.168.1.10 uid 0
    cache expires 598sec mtu 1400
```

Na primeira tentativa, o `r2` avisou o tamanho máximo com um ICMP. Na segunda, o pacote nem saiu do `pc`: o kernel já tinha guardado o MTU daquele destino, por 10 minutos. Por isso bloquear **todo** ICMP num firewall é má ideia: sem o "Frag needed", conexões TCP com pacotes grandes travam sem erro claro, o famoso *PMTU black hole*, comum em VPNs e túneis.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| ping falha e a aplicação responde | ICMP bloqueado no destino ou no caminho | `curl` ou `nc -zv host porta` |
| traceroute com `*` no fim | destino descarta as sondas UDP | `traceroute -T -p <porta>` ou `-I` |
| `*` num salto do meio e o resto responde | roteador que não gera Time Exceeded (rate limit, política) | ignore se os saltos seguintes respondem |
| SSH conecta e trava ao listar arquivos, ou HTTPS trava no meio | PMTU black hole: ICMP "frag needed" bloqueado | `ping -M do -s <tamanho>` diminuindo até passar |
| `Destination Net Unreachable` | algum roteador no caminho sem rota | o `From` da mensagem diz qual |

## Teste seu entendimento

<details>
<summary>O ping para um servidor dá 100% de perda. O servidor está fora do ar?</summary>
<p>Não necessariamente. O ICMP pode estar bloqueado por firewall, como no laboratório, em que o <code>curl</code> funcionou com o ping falhando. Teste a porta da aplicação antes de concluir.</p>
</details>

<details>
<summary>Como o traceroute descobre o endereço de cada roteador do caminho?</summary>
<p>Mandando pacotes com TTL crescente. Cada roteador que zera o TTL descarta o pacote e responde com ICMP Time Exceeded, usando o próprio endereço como origem.</p>
</details>

<details>
<summary>Por que não bloquear todo ICMP no firewall?</summary>
<p>Porque mensagens como "Fragmentation needed" fazem parte do funcionamento normal da rede. Sem elas, o Path MTU Discovery falha e conexões com pacotes grandes travam. O comum é limitar a taxa e permitir os tipos essenciais.</p>
</details>
