---
title: "NAT e PAT: tradução de endereços"
description: "Como uma rede inteira compartilha um único IP público usando NAT e PAT."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ipv4-enderecamento-essencial]
related: [redes/access-control-lists-acl, redes/vpn-redes-privadas-virtuais, redes/roteamento-ip-estatico-e-dinamico]
fontes:
  - { titulo: "RFC 3022: Traditional IP Network Address Translator", url: "https://datatracker.ietf.org/doc/html/rfc3022" }
  - { titulo: "AWS: NAT gateways", url: "https://docs.aws.amazon.com/vpc/latest/userguide/vpc-nat-gateway.html" }
  - { titulo: "Wikipedia: Network address translation", url: "https://en.wikipedia.org/wiki/Network_address_translation" }
---

![Diagrama animado de PAT: pc em 192.168.1.10 e pc2 em 192.168.1.11, os dois com porta de origem 40000, passam pelo roteador r1 com IP público 198.51.100.2 e chegam ao srv em 203.0.113.10; o srv vê o mesmo IP com as portas 40000 e 8176](./img/nat-pat-portas.gif)

## Em 30 segundos

- **NAT** troca o endereço IP de pacotes que atravessam o roteador. É o que leva uma rede privada (192.168.x, 10.x) para a internet, onde esses endereços não são roteados.
- **PAT** (NAT overload, masquerade) também troca a **porta**, e com isso uma casa ou empresa inteira usa um único IP público.
- O roteador guarda cada tradução numa tabela de estado (o `conntrack` no Linux). As respostas são desfeitas com base nela; conexões que chegam de fora sem entrada na tabela não têm para onde ir.

## Por que NAT existe

Os endereços privados da RFC 1918 se repetem em milhões de redes, e por isso nenhum roteador da internet aceita rotas para eles. Para um host privado falar com a internet, alguém precisa trocar a origem do pacote por um IP público e desfazer a troca na resposta.

| Tipo | Tradução | Uso típico |
|---|---|---|
| NAT estático | 1 IP interno ↔ 1 IP público fixo | publicar um servidor interno |
| NAT dinâmico | IP interno → um IP de um pool | pouco usado hoje |
| PAT / masquerade | vários IPs internos → 1 IP público, diferenciados por porta | casas, empresas, NAT Gateway na nuvem |
| Port forwarding (DNAT) | IP público:porta → IP interno:porta | expor um serviço atrás do NAT |

## Na prática: sem NAT, com NAT e com PAT

O laboratório usa namespaces de rede do Linux dentro de um container: `pc` e `pc2` na LAN 192.168.1.0/24, `r1` como roteador de borda com o IP público 198.51.100.2, `r2` como roteador do provedor e `srv` em 203.0.113.10.

**Sem NAT**, o pacote sai da LAN com a origem privada:

```console
$ ping -c 2 -W 1 203.0.113.10                # no pc
2 packets transmitted, 0 received, 100% packet loss, time 1053ms

$ tcpdump -lni eth0 icmp                     # no r2, o provedor
IP 192.168.1.10 > 203.0.113.10: ICMP echo request, id 270, seq 1, length 64

$ ip route get 192.168.1.10                  # no r2
RTNETLINK answers: Network unreachable
$ nstat -az | grep ReversePath               # no r2
TcpExtIPReversePathFilter       5                  0.0
```

O provedor recebeu o pacote, mas não tem rota para 192.168.1.0/24, e o filtro de caminho reverso (`rp_filter`) o descartou na entrada. Na internet real acontece o mesmo: provedores descartam origens privadas.

**Com masquerade** no `r1`:

```console
$ iptables -t nat -A POSTROUTING -o wan0 -j MASQUERADE    # no r1
$ ping -c 2 -W 1 203.0.113.10                             # no pc
2 packets transmitted, 2 received, 0% packet loss, time 1057ms

$ tcpdump -lni eth0 icmp                                  # no srv
IP 198.51.100.2 > 203.0.113.10: ICMP echo request, id 248, seq 1, length 64
IP 203.0.113.10 > 198.51.100.2: ICMP echo reply, id 248, seq 1, length 64
```

O `srv` só conhece o IP público do `r1`. **PAT**: os dois computadores da LAN usando a mesma porta de origem, 40000, ao mesmo tempo:

```console
$ curl -s --local-port 40000 http://203.0.113.10/      # no pc
ola-do-srv
$ curl -s --local-port 40000 http://203.0.113.10/      # no pc2
ola-do-srv

$ tcpdump -lni eth0 "tcp[tcpflags] & tcp-syn != 0"     # no srv
IP 198.51.100.2.40000 > 203.0.113.10.80: Flags [S], ...
IP 198.51.100.2.8176 > 203.0.113.10.80: Flags [S], ...

$ conntrack -L -p tcp                                  # no r1
tcp 6 116 TIME_WAIT src=192.168.1.11 dst=203.0.113.10 sport=40000 dport=80 src=203.0.113.10 dst=198.51.100.2 sport=80 dport=8176 [ASSURED]
tcp 6 116 TIME_WAIT src=192.168.1.10 dst=203.0.113.10 sport=40000 dport=80 src=203.0.113.10 dst=198.51.100.2 sport=80 dport=40000 [ASSURED]
```

As duas conexões teriam a mesma origem do ponto de vista do `srv` (198.51.100.2:40000). O `r1` manteve a porta do primeiro cliente e trocou a do segundo para 8176. Cada linha do `conntrack` tem as duas direções: a original, com o IP privado, e a de resposta, com a porta traduzida. É com ela que o `r1` sabe que a resposta para a porta 8176 vai para o `pc2`.

## Port forwarding

Para expor um serviço interno, a tradução é no destino (DNAT):

```bash
iptables -t nat -A PREROUTING -i wan0 -p tcp --dport 443 -j DNAT --to-destination 192.168.1.20:443
```

```
203.0.113.5:443 → 192.168.1.20:443
```

## NAT não é firewall

O NAT dificulta conexões iniciadas de fora como efeito colateral: sem uma entrada no `conntrack`, o roteador não sabe para quem mandar o pacote. Mas não filtra nada que tenha uma tradução, não inspeciona conteúdo e não protege contra quem já está dentro. O controle de tráfego continua sendo trabalho de firewall e [[access-control-lists-acl|ACLs]], mesmo que as duas funções morem no mesmo equipamento.

Na nuvem, o **NAT Gateway** da AWS e o Cloud NAT do GCP fazem PAT para instâncias em subnets privadas. Cada IP público aguenta cerca de 64 mil portas por destino, e serviços com muitas conexões para o mesmo endereço (um banco externo, uma API) podem esgotar as portas: o erro aparece como timeouts de conexão intermitentes.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| rede interna sem internet, gateway responde | falta a regra de NAT/masquerade | `iptables -t nat -S` e `tcpdump` no lado externo |
| servidor publicado não abre de fora | port forwarding ausente, ou firewall bloqueando | `conntrack -L` e contadores das regras |
| timeouts intermitentes para um destino só | portas do PAT esgotadas | métricas do NAT Gateway; `conntrack -C` contra `nf_conntrack_max` |
| SIP, FTP ativo ou IPsec falham atrás do NAT | protocolo que carrega IP dentro dos dados | helpers de NAT, NAT-T (UDP 4500) ou outro protocolo |
| log do servidor só mostra um IP de clientes | todos atrás do mesmo PAT | `X-Forwarded-For` ou o IP de origem antes do NAT |

## Teste seu entendimento

<details>
<summary>Por que o ping sem NAT falhou, se o pacote chegou ao provedor?</summary>
<p>Porque a origem era 192.168.1.10, um endereço privado. O provedor não tem rota de volta para ele e descartou o pacote. Com o masquerade, a origem vira o IP público do roteador, que é roteável.</p>
</details>

<details>
<summary>Dois computadores atrás do mesmo PAT usam a mesma porta de origem. Como o roteador separa as respostas?</summary>
<p>Trocando a porta de um deles, como o 40000 que virou 8176 no laboratório. A tabela de conexões guarda a tradução, e a resposta para cada porta pública volta para o host certo.</p>
</details>

<details>
<summary>NAT protege a rede interna?</summary>
<p>Só como efeito colateral, ao não saber entregar conexões iniciadas de fora. Ele não filtra tráfego permitido, não inspeciona nada e não ajuda contra ameaças internas. Proteção é papel do firewall.</p>
</details>
