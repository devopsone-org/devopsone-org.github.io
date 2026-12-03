---
title: "ACL: filtrando tráfego em redes"
description: "Listas de controle de acesso decidem, regra por regra e em ordem, o que passa e o que é bloqueado."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ipv4-enderecamento-essencial]
related: [redes/nat-e-pat]
fontes:
  - { titulo: "ArchWiki: iptables", url: "https://wiki.archlinux.org/title/Iptables" }
  - { titulo: "Cisco: Configure and Filter IP Access Lists", url: "https://www.cisco.com/c/en/us/support/docs/ip/access-lists/26448-ACLsamples.html" }
  - { titulo: "AWS: Network ACLs (stateless) e security groups", url: "https://docs.aws.amazon.com/vpc/latest/userguide/vpc-network-acls.html" }
---

![Comparação animada de duas ACLs no roteador r1 para bloquear o pc2: na ordem errada, a regra que libera 192.168.0.0/16 vem antes do DROP do pc2, o pc2 acessa o servidor e o DROP tem 0 pacotes; na ordem certa, o DROP vem primeiro, o pc2 é bloqueado e a regra conta 2 pacotes](./img/acl-ordem-regras.gif)

## Em 30 segundos

- Uma **ACL** é uma lista ordenada de regras. O pacote é comparado de cima para baixo, e a **primeira regra que casa decide**.
- Regras específicas vão **antes** das gerais. No fim existe quase sempre um **deny implícito**: o que não foi liberado é bloqueado.
- ACL **stateless** avalia cada pacote isoladamente, então o retorno precisa de regra própria. Um firewall **stateful** reconhece o tráfego de resposta de uma conexão já aceita.

## O que é uma ACL

**Access Control List** é um conjunto ordenado de regras usado para permitir ou bloquear tráfego, aplicável em roteadores, switches de camada 3, firewalls e outros dispositivos.

## Processamento de cima para baixo

As regras são avaliadas em ordem; quando uma regra corresponde, sua ação é aplicada e a avaliação daquela ACL normalmente se encerra ali: **a primeira correspondência vence**.

```
Pacote → Regra 1 → casou? → ação (permit/deny)
              não casou ↓
           Regra 2 → casou? → ação
              não casou ↓
           Regra 3 → casou? → ação
              não casou ↓
           Ação final (normalmente deny implícito)
```

## Ordem importa

```
Ordem errada:
1. permitir toda a rede
2. negar host específico    ← nunca é alcançada, regra 1 já decidiu tudo

Ordem correta:
1. negar host específico
2. permitir toda a rede
```

> Uma regra específica colocada depois de uma regra geral que já permite o tráfego pode nunca ser avaliada. É o erro mais comum ao montar uma ACL.

## Na prática: ordem de regras no iptables

No Linux, a chain `FORWARD` do iptables faz o papel de ACL para o tráfego que atravessa um roteador. No laboratório, o roteador `r1` liga duas VLANs internas (o `pc` em 192.168.10.10 e o `pc2` em 192.168.20.10) a um servidor web em 203.0.113.10. A política padrão da chain é `DROP`, e o objetivo é bloquear o `pc2`. Primeiro, com a regra geral antes:

```console
# iptables -P FORWARD DROP
# iptables -A FORWARD -s 192.168.0.0/16 -j ACCEPT
# iptables -A FORWARD -s 192.168.20.10 -j DROP
# iptables -A FORWARD -d 192.168.0.0/16 -j ACCEPT
$ wget -qO- http://203.0.113.10/              # no pc2
srv-ok
# iptables -L FORWARD -v -n --line-numbers
Chain FORWARD (policy DROP 0 packets, 0 bytes)
num   pkts bytes target     prot opt in     out     source               destination
1        7   470 ACCEPT     all  --  *      *       192.168.0.0/16       0.0.0.0/0
2        0     0 DROP       all  --  *      *       192.168.20.10        0.0.0.0/0
3        5   460 ACCEPT     all  --  *      *       0.0.0.0/0            192.168.0.0/16
```

O `pc2` passou, e os contadores mostram por quê: a regra 1 casou com os 7 pacotes de ida, e o `DROP` nunca foi avaliado (0 pacotes). Invertendo a ordem e zerando os contadores:

```console
# iptables -D FORWARD 2
# iptables -I FORWARD 1 -s 192.168.20.10 -j DROP
$ wget -qO- -T2 http://203.0.113.10/          # no pc2
wget: download timed out
$ wget -qO- -T2 http://203.0.113.10/          # no pc
srv-ok
# iptables -L FORWARD -v -n --line-numbers
num   pkts bytes target     prot opt in     out     source               destination
1        2   120 DROP       all  --  *      *       192.168.20.10        0.0.0.0/0
2        7   470 ACCEPT     all  --  *      *       192.168.0.0/16       0.0.0.0/0
3        5   460 ACCEPT     all  --  *      *       0.0.0.0/0            192.168.0.0/16
```

Os 2 pacotes no `DROP` são o SYN do `pc2` e a retransmissão dele. Contadores por regra são a forma mais rápida de descobrir qual regra está decidindo de verdade; equipamentos de rede mostram o mesmo com `show access-lists`.

### Stateless x stateful

Agora uma regra estendida: liberar só HTTP (TCP 80) da rede interna para o servidor, e nada mais.

```console
# iptables -F FORWARD
# iptables -A FORWARD -s 192.168.0.0/16 -d 203.0.113.10 -p tcp --dport 80 -j ACCEPT
$ wget -qO- -T2 http://203.0.113.10/          # no pc
wget: download timed out
```

O SYN passou, mas a resposta do servidor (origem porta 80, destino uma porta alta do `pc`) não casa com nenhuma regra e cai na política `DROP`. É assim que uma ACL stateless se comporta: o retorno precisaria de uma regra própria, aberta para portas altas. A alternativa é deixar o firewall lembrar das conexões:

```console
# iptables -I FORWARD 1 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
$ wget -qO- -T2 http://203.0.113.10/          # no pc
srv-ok
$ wget -qO- -T2 http://203.0.113.10:8080/     # no pc
wget: download timed out
# iptables -L FORWARD -v -n --line-numbers
Chain FORWARD (policy DROP 3 packets, 180 bytes)
num   pkts bytes target     prot opt in     out     source               destination
1       11   870 ACCEPT     all  --  *      *       0.0.0.0/0            0.0.0.0/0            ctstate RELATED,ESTABLISHED
2        1    60 ACCEPT     tcp  --  *      *       192.168.0.0/16       203.0.113.10         tcp dpt:80
```

A regra 2 só precisou casar com 1 pacote, o SYN que abriu a conexão. Os outros 11, nos dois sentidos, foram aceitos pelo estado. A porta 8080 continua bloqueada, e os 3 pacotes da política padrão são as tentativas dela. Security groups da AWS e NetworkPolicies do Kubernetes funcionam assim, stateful; as Network ACLs da AWS são stateless e exigem a regra de retorno.

## ACL Standard x Extended

- **Standard**: filtra principalmente com base no endereço IP de **origem**.
- **Extended**: pode considerar origem, destino, protocolo e portas. Muito mais detalhada.

```
Exemplo (ACL Estendida):
Permitir: origem 10.0.0.0/8 → destino servidor web → TCP porta 443
```

## Implicit Deny

Em muitas ACLs tradicionais, existe uma negação implícita ao final: o que não corresponder a nenhuma regra de permissão explícita é bloqueado por padrão.

## ACL Stateless x Firewall Stateful

- **ACL simples (stateless)**: avalia pacotes segundo critérios, sem necessariamente acompanhar o estado completo da conexão.
- **Firewall stateful**: acompanha o estado das sessões, entendendo automaticamente que o tráfego de retorno de uma conexão permitida também deve ser permitido.

## Entrada x saída

ACL pode ser aplicada ao tráfego que entra ou sai de uma interface, dependendo da plataforma, e a posição de aplicação (qual interface, qual direção) altera completamente o resultado prático da mesma lista de regras.

ACL controla tráfego e acesso, mas **não substitui** autenticação. Ao montar qualquer conjunto de regras, o princípio mais importante é o da menor permissão: liberar só o necessário.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| tráfego que deveria ser bloqueado passa | regra geral acima da específica | contadores por regra: a específica fica em 0 |
| conexão abre e a resposta não volta | ACL stateless sem regra de retorno | captura dos dois lados: o SYN-ACK sai do servidor e não chega |
| tudo parou depois de adicionar uma ACL | deny implícito no fim pegando o resto do tráfego | `iptables -L -v` (contador da policy) ou `show access-lists` |
| a mesma ACL funciona num roteador e não no outro | aplicada na interface ou na direção (in/out) errada | onde e em que sentido ela foi aplicada |
| regra nova não tem efeito nenhum | inserida depois de uma regra que já decide (`-A` em vez de `-I`) | `--line-numbers` para ver a posição |

## Teste seu entendimento

<details>
<summary>No primeiro teste do laboratório, por que o <code>DROP</code> do <code>pc2</code> tinha 0 pacotes?</summary>
<p>Porque a regra 1, que aceita toda a rede 192.168.0.0/16, já casava com o tráfego do <code>pc2</code>. Na ACL, a primeira correspondência decide, e o pacote nunca chegou à regra 2.</p>
</details>

<details>
<summary>Com uma ACL stateless, o que é preciso liberar para que clientes internos acessem um site HTTPS externo?</summary>
<p>A ida (destino porta 443) e a volta: pacotes com origem na porta 443 para as portas efêmeras dos clientes (algo como 1024 a 65535). Um firewall stateful dispensa a segunda regra, porque reconhece a resposta como parte da conexão.</p>
</details>

<details>
<summary>Onde aplicar uma ACL estendida que bloqueia um tráfego específico: perto da origem ou do destino?</summary>
<p>Perto da origem, porque ela é precisa o bastante para não bloquear mais do que deve e o tráfego indesejado não atravessa a rede à toa. A ACL standard, que só olha a origem, costuma ficar perto do destino para não cortar acessos a outros lugares.</p>
</details>
