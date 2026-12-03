---
title: "Troubleshooting de rede no Linux em 7 passos"
description: "Diagnosticar uma camada de cada vez, de interface a serviço, evita perder tempo testando a coisa errada primeiro."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos, redes/icmp-ping-e-traceroute]
related: [redes/dns-sistema-de-nomes-de-dominio, redes/tcp-x-udp]
fontes:
  - { titulo: "Red Hat Blog: A beginner's guide to network troubleshooting in Linux", url: "https://www.redhat.com/en/blog/beginners-guide-network-troubleshooting-linux" }
  - { titulo: "Daniil Baturin: iproute2 cheat sheet", url: "https://baturin.org/docs/iproute2/" }
  - { titulo: "Julia Evans: tcpdump is amazing", url: "https://jvns.ca/blog/2016/03/16/tcpdump-is-amazing/" }
---

![Terminal animado: ip -br addr mostra a interface UP com IP, ip route mostra a rota default, ping no gateway responde, dig resolve o nome e nc na porta 443 falha com connection refused](./img/troubleshooting-rede.gif)

## Em 30 segundos

- Teste de baixo para cima: interface, IP, rota, gateway, DNS, porta e aplicação. Cada passo só faz sentido se o anterior passou.
- `ping` testa ICMP, não o seu serviço. Para saber se a aplicação responde, teste a porta e o protocolo dela.
- No fim do post tem um script que faz o roteiro sozinho e para na primeira camada que falhar.

## O roteiro de diagnóstico

| # | Pergunta | Comando | Se falhar, olhe |
|---|---|---|---|
| 1 | A interface está UP? | `ip -br link` | cabo, Wi-Fi, driver, `ip link set dev X up` |
| 2 | Tem o IP correto? | `ip -br addr` | DHCP, NetworkManager, netplan |
| 3 | Existe rota default? | `ip route` | gateway no DHCP ou na configuração estática |
| 4 | O gateway responde? | `ping -c1 <gateway>` | rede local, VLAN, ARP (`ip neigh`) |
| 5 | Um IP externo responde? | `ping -c1 1.1.1.1` | firewall de saída, NAT, roteamento |
| 6 | O DNS resolve? | `dig +short <nome>` | `/etc/resolv.conf`, `resolvectl status` |
| 7 | A porta do serviço responde? | `nc -vz <host> <porta>`, `curl -v` | serviço parado, firewall, porta errada |

Testar uma camada de cada vez evita o erro comum de assumir "problema de DNS" quando, na verdade, a interface nem está com IP configurado. O GIF do topo segue exatamente essa ordem, e o problema só aparece no último passo: o host existe, a rede funciona, mas nada escuta na porta 443.

## Ferramentas modernas (ip, ss) x legadas

```bash
ip -br addr        # substitui ifconfig, uma linha por interface
ip -br link        # estado das interfaces
ip route           # substitui route -n e netstat -r
ip route get 1.1.1.1   # qual rota e interface seriam usadas para esse destino
ip neigh           # tabela ARP, substitui arp -n
ss -tulpn          # substitui netstat -tulpn, sockets em escuta
```

`ifconfig` e `netstat` ainda existem em muitas distros, mas fazem parte do pacote `net-tools`, que está parado há anos. A suíte `ip` (iproute2) é a ferramenta atual. O `-br` (brief) deixa a saída curta o suficiente para ler de relance.

## Diagnóstico de conectividade e aplicação

```bash
ping -c3 1.1.1.1                   # alcance ICMP
tracepath exemplo.com              # caminho até o destino, sem precisar de root
mtr -rwc 20 exemplo.com            # traceroute contínuo, mostra perda por salto
dig +short exemplo.com             # resolve o nome
getent hosts exemplo.com           # resolve do jeito que as aplicações resolvem
nc -vz exemplo.com 443             # a porta TCP aceita conexão?
curl -v https://exemplo.com        # a aplicação responde, com TLS e HTTP de verdade
```

Vale entender a diferença entre `dig` e `getent`: o `dig` pergunta direto ao servidor DNS, enquanto o `getent` segue a ordem do `/etc/nsswitch.conf`, passando antes pelo `/etc/hosts`. Se os dois discordam, tem uma entrada esquecida no `/etc/hosts`.

## Dois cenários didáticos

1. `ping 1.1.1.1` funciona, mas `ping nome.exemplo` falha: problema de DNS, não de conectividade.
2. DNS resolve e `ping` funciona, mas `curl` para HTTPS falha: verifique se a porta 443 está aberta e se o serviço está de fato escutando nela.

No segundo caso, a mensagem de erro já diz muito:

| Erro | Significado |
|---|---|
| `Connection refused` | o host respondeu, mas nada escuta na porta (ou um firewall devolveu RST) |
| `Connection timed out` | o pacote se perdeu no caminho, normalmente um firewall com DROP |
| `No route to host` | não há rota, ou um firewall respondeu com ICMP unreachable |
| `Could not resolve host` | falhou no DNS, antes de tentar qualquer conexão |
| `SSL certificate problem` | a rede está ok; o problema é o certificado |

## Arquivos de configuração relevantes

- **/etc/resolv.conf**: resolvedores DNS usados pelo host. Com systemd-resolved, ele aponta para `127.0.0.53` e o resolver real aparece em `resolvectl status`.
- **/etc/hosts**: mapeamentos estáticos de nome para IP.
- **/etc/nsswitch.conf**: a ordem das fontes de resolução de nomes (`files dns` = `/etc/hosts` antes do DNS).

A rota padrão (`0.0.0.0/0`) só é usada quando não existe rota mais específica para o destino. No roteamento IP, o prefixo mais específico sempre ganha (longest prefix match). O `ip route get <ip>` mostra qual rota venceu.

## Na prática: o roteiro em um script

O roteiro manual vira um script que qualquer pessoa do time pode rodar e que serve de primeiro passo num runbook:

```bash
#!/usr/bin/env bash
# Uso: ./diag-rede.sh <host> <porta>
# Testa a rede de baixo para cima e para na primeira camada que falhar.
set -u
host=${1:?informe o host}; porta=${2:?informe a porta}

ok()    { printf '  ok     %s\n' "$1"; }
aviso() { printf '  aviso  %s\n' "$1"; }
falha() { printf '  FALHA  %s\n' "$1"; exit 1; }

read -r gw dev < <(ip route show default | awk '{print $3, $5; exit}')
[ -n "${dev:-}" ] || falha "sem rota default (ip route)"

ip -br link show "$dev" | grep -qE ' (UP|UNKNOWN) ' || falha "interface $dev não está UP (ip link)"
ok "interface $dev UP"

ip -4 -br addr show "$dev" | grep -q '/' || falha "interface $dev sem IPv4 (ip addr)"
ok "IPv4 em $dev: $(ip -4 -br addr show "$dev" | awk '{print $3}')"

ok "rota default via $gw"
ping -c1 -W2 "$gw" >/dev/null 2>&1 && ok "gateway $gw responde" \
  || aviso "gateway $gw não respondeu ao ping (pode ser só filtro de ICMP)"

ip=$(getent ahostsv4 "$host" | awk '{print $1; exit}')
[ -n "$ip" ] || falha "DNS não resolve $host (veja /etc/resolv.conf)"
ok "DNS: $host -> $ip"

nc -z -w3 "$ip" "$porta" 2>/dev/null || falha "porta $porta/tcp não responde em $ip"
ok "porta $porta/tcp aberta em $ip"
```

Três execuções, com IPs de documentação:

```console
$ ./diag-rede.sh example.com 443
  ok     interface eth0 UP
  ok     IPv4 em eth0: 192.0.2.15/24
  ok     rota default via 192.0.2.1
  ok     gateway 192.0.2.1 responde
  ok     DNS: example.com -> 203.0.113.10
  ok     porta 443/tcp aberta em 203.0.113.10

$ ./diag-rede.sh example.com 81
  ...
  FALHA  porta 81/tcp não responde em 203.0.113.10

$ ./diag-rede.sh nao-existe.invalid 443
  ...
  FALHA  DNS não resolve nao-existe.invalid (veja /etc/resolv.conf)
```

O gateway que não responde a ping gera só um aviso, porque muitos roteadores filtram ICMP e o resto da rede funciona mesmo assim. O script usa `getent` de propósito: ele resolve o nome do mesmo jeito que a aplicação resolveria.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Network is unreachable` | sem rota para o destino, nem default | `ip route get <destino>` |
| `No route to host` com rota existente | ARP sem resposta no próximo salto, ou firewall rejeitando com ICMP | `ip neigh` (`FAILED`) e `tcpdump` na interface |
| `Connection refused` | o host respondeu, mas nada escuta na porta | `ss -ltnp` no servidor |
| conexão fica pendurada até o timeout | firewall descartando em silêncio, ou resposta voltando por outro caminho | `tcpdump` nas duas pontas: o SYN chega? o SYN-ACK sai? |
| `ping` por IP funciona e por nome não | DNS: `/etc/resolv.conf`, servidor inalcançável ou nome inexistente | `getent hosts <nome>` e `dig <nome>` |

## Teste seu entendimento

<details>
<summary><code>ping 1.1.1.1</code> funciona e <code>curl https://exemplo.com</code> retorna <code>Could not resolve host</code>. Onde está o problema?</summary>
<p>No DNS. A conectividade IP está funcionando; o curl falhou antes mesmo de tentar a conexão. Comece por <code>/etc/resolv.conf</code> e <code>resolvectl status</code>.</p>
</details>

<details>
<summary><code>dig +short app.interno</code> retorna um IP e <code>getent hosts app.interno</code> retorna outro. Por quê?</summary>
<p>O <code>getent</code> consulta o <code>/etc/hosts</code> antes do DNS (conforme o <code>nsswitch.conf</code>), e o <code>dig</code> vai direto ao servidor DNS. Há uma entrada fixa no <code>/etc/hosts</code>, e é ela que as aplicações estão usando.</p>
</details>

<details>
<summary>O gateway não responde ao ping, mas a internet funciona. Isso é problema?</summary>
<p>Normalmente não. Muitos roteadores e firewalls descartam ICMP direcionado a eles. Se as camadas de cima funcionam, o caminho está ok.</p>
</details>
