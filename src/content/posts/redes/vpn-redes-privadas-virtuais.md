---
title: "VPN: redes privadas virtuais"
description: "Como criar um túnel privado sobre uma infraestrutura pública compartilhada como a internet."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ipv4-enderecamento-essencial]
related: [redes/ssh-ftp-sftp-ftps, redes/nat-e-pat]
fontes:
  - { titulo: "WireGuard: Quick Start", url: "https://www.wireguard.com/quickstart/" }
  - { titulo: "Cloudflare: O que é uma VPN?", url: "https://www.cloudflare.com/pt-br/learning/access-management/what-is-a-vpn/" }
  - { titulo: "Cloudflare: O que é IPsec?", url: "https://www.cloudflare.com/pt-br/learning/network-layer/what-is-ipsec/" }
---

![Diagrama animado de uma VPN WireGuard: o pc em casa, com wg0 10.99.0.2, passa pelo roteador NAT 198.51.100.2 e chega ao gateway VPN em 203.0.113.10 na porta 51820, que entrega o tráfego à intranet em 10.20.0.5; no caminho só existe UDP cifrado](./img/vpn-wireguard.gif)

## Em 30 segundos

- Uma **VPN** encapsula pacotes de uma rede privada dentro de pacotes cifrados que atravessam a internet. Para as pontas, é como se existisse um cabo entre elas.
- **Site-to-site** liga redes inteiras (matriz e filial, on-premise e nuvem). **Remote access** liga um dispositivo à rede da empresa.
- IPsec, WireGuard e VPNs TLS (OpenVPN) fazem a mesma coisa de jeitos diferentes. O **WireGuard** é o mais simples: uma interface de rede, um par de chaves por ponta e UDP.

## O que é VPN

```
Escritório A ⇄ [túnel cifrado] ⇄ Internet ⇄ [túnel cifrado] ⇄ Escritório B
```

Quem está no caminho vê pacotes cifrados entre dois IPs públicos. Quem está nas pontas vê os endereços internos, como se estivessem na mesma rede.

| Tipo | Liga | Exemplo |
|---|---|---|
| Site-to-site | rede ↔ rede, entre gateways | filial ↔ matriz, datacenter ↔ VPC (AWS Site-to-Site VPN) |
| Remote access | dispositivo ↔ rede | notebook em casa ↔ rede corporativa |

## IPsec, WireGuard e TLS

| | IPsec | WireGuard | VPN TLS (OpenVPN) |
|---|---|---|---|
| Transporte | ESP (protocolo IP 50), ou UDP 4500 atrás de NAT | UDP, porta configurável | UDP ou TCP, porta configurável |
| Negociação | IKE, muitas opções de algoritmo | chaves fixas, algoritmos fixos | TLS com certificados |
| Configuração | complexa, padrão em equipamentos | poucas linhas | média |
| Onde aparece | VPN site-to-site de nuvens e firewalls | remote access moderno, malhas (Tailscale) | remote access corporativo |

No IPsec, o **ESP** cifra e autentica; o **AH** só autentica, sem cifrar, e é raro hoje. O **modo túnel** encapsula o pacote IP inteiro dentro de um novo, e é o usado entre gateways; o **modo transporte** protege só o conteúdo, entre dois hosts.

## Na prática: WireGuard atravessando NAT

Num laboratório com namespaces de rede do Linux: o `pc` fica numa casa, atrás do roteador `r1`, que faz NAT para o IP público 198.51.100.2. O `srv` (203.0.113.10) é o gateway VPN do escritório, e atrás dele há a intranet 10.20.0.0/24, com um servidor web em 10.20.0.5. Sem VPN:

```console
$ curl -s -m 3 http://10.20.0.5/
$ echo $?
7
```

A configuração das duas pontas, com um par de chaves para cada uma (`wg genkey | tee chave | wg pubkey`):

```bash
# gateway (srv): escuta na 51820 e aceita só o IP de túnel do pc
ip link add wg0 type wireguard
wg set wg0 listen-port 51820 private-key srv.key peer <pub-do-pc> allowed-ips 10.99.0.2/32
ip addr add 10.99.0.1/24 dev wg0 && ip link set wg0 up

# pc: aponta para o gateway e manda a intranet pelo túnel
ip link add wg0 type wireguard
wg set wg0 private-key pc.key peer <pub-do-srv> endpoint 203.0.113.10:51820 \
    allowed-ips 10.99.0.0/24,10.20.0.0/24 persistent-keepalive 25
ip addr add 10.99.0.2/24 dev wg0 && ip link set wg0 up
ip route add 10.20.0.0/24 dev wg0
```

```console
$ curl -s -m 3 http://10.20.0.5/
intranet-ok
```

No roteador da casa, a captura mostra só isto:

```console
IP 198.51.100.2.49426 > 203.0.113.10.51820: UDP, length 96
IP 203.0.113.10.51820 > 198.51.100.2.49426: UDP, length 96
IP 198.51.100.2.49426 > 203.0.113.10.51820: UDP, length 96
IP 198.51.100.2.49426 > 203.0.113.10.51820: UDP, length 160
IP 203.0.113.10.51820 > 198.51.100.2.49426: UDP, length 96
IP 203.0.113.10.51820 > 198.51.100.2.49426: UDP, length 304
```

Handshake e a requisição HTTP, tudo como UDP opaco. Do lado de dentro, o servidor da intranet vê a conexão vindo do IP de túnel:

```console
IP 10.99.0.2.38788 > 10.20.0.5.80: Flags [S], ... options [mss 1380,...]
```

O MSS 1380 (em vez de 1460) reflete o MTU menor do túnel, 1420, que desconta o cabeçalho extra do WireGuard. E o estado do túnel no `pc`:

```console
$ wg show wg0
peer: (chave pública do srv)
  endpoint: 203.0.113.10:51820
  allowed ips: 10.99.0.0/24, 10.20.0.0/24
  latest handshake: Now
  transfer: 780 B received, 724 B sent
  persistent keepalive: every 25 seconds
```

O `allowed-ips` faz dois papéis: no envio, é a tabela de rotas do túnel (o que vai para aquele peer); no recebimento, é um filtro (só aceita pacotes com origem dentro dessas faixas). O `persistent-keepalive` mantém a entrada do NAT da casa aberta, para o gateway conseguir mandar pacotes ao `pc` mesmo sem tráfego.

## Split tunnel e full tunnel

- **Split tunnel**: só as redes da empresa vão pela VPN (como o `allowed-ips` do laboratório). Menos carga no concentrador; o resto do tráfego sai direto para a internet.
- **Full tunnel**: tudo passa pela VPN (`allowed-ips 0.0.0.0/0`). Mais controle e inspeção centralizados, mais banda e latência.

## O que VPN não resolve

- **Endpoint comprometido**: o túnel protege o caminho, não a máquina na ponta. Um notebook infectado na VPN é um notebook infectado dentro da rede.
- **VPN não é VLAN**: VLAN segmenta a camada 2 dentro de uma rede; VPN liga redes através de outra.
- **VPN não é anonimato**: o tráfego sai na outra ponta, e quem a opera vê tudo o que passa por ela.
- **Acesso amplo demais**: VPN tradicional costuma dar acesso à rede inteira. Modelos *zero trust* trocam isso por acesso por aplicação, com identidade verificada a cada pedido.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| túnel sobe e para de funcionar depois de minutos parado | entrada do NAT expirou | `persistent-keepalive` (WireGuard) ou DPD (IPsec) |
| `latest handshake` nunca aparece | porta UDP bloqueada ou endpoint errado | `tcpdump udp port 51820` dos dois lados |
| ping pela VPN funciona e HTTPS ou SSH travam | MTU do túnel: pacotes grandes descartados | `ping -M do -s 1400` pelo túnel; MSS clamping |
| site-to-site entre filiais não roteia | faixas de IP sobrepostas | compare os prefixos das duas pontas |
| IPsec negocia a fase 1 e falha na 2 | propostas de algoritmo ou redes (selectors) diferentes | log do IKE nos dois gateways |

## Teste seu entendimento

<details>
<summary>No laboratório, o que alguém capturando o tráfego da casa consegue ver?</summary>
<p>Só pacotes UDP entre 198.51.100.2 e 203.0.113.10 na porta 51820, e os tamanhos deles. O endereço da intranet, a requisição HTTP e a resposta vão cifrados dentro do túnel.</p>
</details>

<details>
<summary>Para que serve o <code>persistent-keepalive</code> num cliente atrás de NAT?</summary>
<p>Para manter viva a tradução no roteador NAT. Sem tráfego, a entrada expira e o gateway não consegue mais mandar pacotes ao cliente até ele falar de novo.</p>
</details>

<details>
<summary>Qual a diferença entre split tunnel e full tunnel?</summary>
<p>No split, só o tráfego destinado às redes da empresa entra na VPN. No full, todo o tráfego do dispositivo passa por ela, inclusive o que vai para a internet.</p>
</details>
