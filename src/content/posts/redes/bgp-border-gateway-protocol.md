---
title: "BGP: o protocolo que roteia a internet entre organizações"
description: "Como provedores e empresas trocam rotas entre si e por que a escolha do caminho depende de política."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/roteamento-ip-estatico-e-dinamico]
related: [redes/mpls-multiprotocol-label-switching]
fontes:
  - { titulo: "Cloudflare: O que é BGP?", url: "https://www.cloudflare.com/pt-br/learning/security/glossary/what-is-bgp/" }
  - { titulo: "FRRouting Docs: BGP", url: "https://docs.frrouting.org/en/latest/bgp.html" }
  - { titulo: "Cloudflare Blog: Understanding how Facebook disappeared from the Internet", url: "https://blog.cloudflare.com/october-2021-facebook-outage/" }
---

![Terminal animado no roteador r1, AS 65001, rodando FRR: a tabela BGP mostra 203.0.113.0/24 por dois vizinhos e escolhe o caminho direto pelo AS 65003; depois de uma route-map que aplica local-preference 200 ao que vem do r2, o melhor caminho passa a ser o mais longo, 65002 65003](./img/bgp-local-pref.gif)

## Em 30 segundos

- O **BGP** troca rotas entre **sistemas autônomos** (AS) por sessões **TCP na porta 179**. Cada rota carrega o **AS-PATH**, a lista de ASes por onde o anúncio passou.
- A escolha do melhor caminho segue uma ordem de atributos: **LOCAL_PREF** vem antes do tamanho do AS-PATH. Política vence distância.
- Um AS descarta qualquer rota que já tenha o próprio número no AS-PATH. É assim que o BGP evita loops entre organizações.

## O que é BGP

**Border Gateway Protocol** é um protocolo Path Vector, usado principalmente entre Sistemas Autônomos (AS). É o protocolo de roteamento entre organizações, o que efetivamente conecta os pedaços independentes da internet.

## Sistema Autônomo (AS)

Conjunto de redes sob administração comum, com política de roteamento coerente para outros domínios. Identificado por um **ASN (Autonomous System Number)**.

```
AS 65001 ↔ AS 65002 ↔ AS 65003 ↔ Internet
```

Existem múltiplos caminhos possíveis entre ASes. A rota escolhida é definida por **política**, não apenas pelo menor número de saltos.

## eBGP x iBGP

- **eBGP**: sessões BGP entre Sistemas Autônomos diferentes.
- **iBGP**: distribuição de informações BGP dentro do mesmo AS.

## Transporte e atributos

BGP utiliza **TCP na porta 179**, diferente dos IGPs, que costumam ter mecanismos próprios de transporte.

- **NLRI**: informação de prefixos alcançáveis anunciados.
- **AS-PATH**: sequência de ASes pelos quais a rota foi anunciada. Usado para prevenção de loops e preferência de caminho. O BGP não escolhe caminho só por distância: usa atributos e políticas.
- **NEXT_HOP**: indica o próximo salto associado à rota.
- **LOCAL_PREF**: usado internamente para influenciar a saída preferida do AS.
- **MED**: sugere a outro AS a preferência de entrada; regra comum é que menor MED costuma ser preferido quando comparável entre anúncios do mesmo AS vizinho.

## Prevenção de loop

Se um AS recebe uma rota contendo seu próprio ASN no AS-PATH, normalmente rejeita essa rota. É sinal de que o anúncio já passou por ali antes.

```
AS65001 vê "65001" no caminho → rejeita
```

## Política acima do menor caminho físico

BGP permite que organizações escolham rotas com base em acordos comerciais, custo, segurança, engenharia de tráfego e preferência administrativa. BGP é fortemente orientado a política, não apenas a métrica técnica pura.

## Na prática: três ASes com FRR

No laboratório, três containers rodam o **FRR**, a suíte de roteamento usada em muitos roteadores baseados em Linux: `r1` no AS 65001, `r2` no AS 65002 e `r3` no AS 65003, ligados em triângulo. O `r3` anuncia 203.0.113.0/24 e o `r1` anuncia 192.0.2.0/24. A configuração do `r1` é curta:

```
router bgp 65001
 bgp router-id 1.1.1.1
 no bgp ebgp-requires-policy
 neighbor 172.31.12.12 remote-as 65002
 neighbor 172.31.13.13 remote-as 65003
 address-family ipv4 unicast
  network 192.0.2.0/24
 exit-address-family
```

O `no bgp ebgp-requires-policy` existe só porque é um laboratório: por padrão, o FRR não anuncia nem aceita nada de um vizinho eBGP sem uma política explícita, o que é a postura certa na internet. Com as sessões estabelecidas:

```console
r1# show bgp summary
Neighbor        V         AS   MsgRcvd   MsgSent   TblVer  InQ OutQ  Up/Down State/PfxRcd   PfxSnt
172.31.12.12    4      65002         5         7        3    0    0 00:00:11            1        2
172.31.13.13    4      65003         5         7        3    0    0 00:00:11            1        2

r1# show bgp ipv4 unicast
     Network          Next Hop            Metric LocPrf Weight Path
 *>  192.0.2.0/24     0.0.0.0                  0         32768 i
 *>  203.0.113.0/24   172.31.13.13             0             0 65003 i
 *                    172.31.12.12                           0 65002 65003 i

$ ss -tn | grep 179
ESTAB 0      0       172.31.12.11:179  172.31.12.12:47092
ESTAB 0      0       172.31.13.11:179  172.31.13.13:48910
```

O `r1` conhece dois caminhos para 203.0.113.0/24: direto pelo AS 65003, ou passando pelo 65002. O `>` marca o escolhido, o de AS-PATH mais curto, e é ele que vai para a tabela de rotas do kernel:

```console
$ ip route | grep 203
203.0.113.0/24 nhid 14 via 172.31.13.13 dev eth1 proto bgp metric 20
```

### Política acima da distância

Suponha que o link com o AS 65003 seja caro, ou pior, e a empresa prefira sair pelo 65002. Uma route-map de entrada aumenta o LOCAL_PREF de tudo que vem do `r2`:

```
route-map VIA-R2 permit 10
 set local-preference 200
router bgp 65001
 address-family ipv4 unicast
  neighbor 172.31.12.12 route-map VIA-R2 in
```

```console
r1# show bgp ipv4 unicast 203.0.113.0/24
Paths: (2 available, best #1, table default)
  65002 65003
    172.31.12.12 from 172.31.12.12 (2.2.2.2)
      Origin IGP, localpref 200, valid, external, best (Local Pref)
  65003
    172.31.13.13 from 172.31.13.13 (3.3.3.3)
      Origin IGP, metric 0, valid, external

$ ip route | grep 203
203.0.113.0/24 nhid 12 via 172.31.12.12 dev eth0 proto bgp metric 20
```

O caminho mais longo venceu, e o FRR diz o motivo: `best (Local Pref)`. O LOCAL_PREF é avaliado antes do AS-PATH, e só vale dentro do AS que o configurou. Para influenciar como os outros chegam até você, as ferramentas são outras, como o MED ou repetir o próprio AS no anúncio (*AS-path prepending*).

### Uma sessão cai

Com a sessão entre `r2` e `r1` desligada (`neighbor 172.31.12.11 shutdown` no `r2`), o `r1` retira as rotas aprendidas por ela e volta para a alternativa:

```console
r1# show bgp summary
172.31.12.12    4      65002        16        20        0    0    0 00:00:03       Active        0
172.31.13.13    4      65003         5         9        5    0    0 00:00:32            1        2
r1# show bgp ipv4 unicast
 *>  203.0.113.0/24   172.31.13.13             0             0 65003 i
```

`Active` é o estado de quem está tentando reabrir a conexão TCP. Aqui a troca foi imediata porque a sessão foi encerrada de forma limpa; se o vizinho simplesmente parasse de responder, o `r1` só perceberia ao estourar o *hold time* (180 segundos por padrão), e é por isso que redes de produção usam BFD junto com o BGP.

Na tabela do `r3`, aliás, não existe nenhum caminho alternativo para o próprio 203.0.113.0/24: qualquer anúncio dele de volta traria `65003` no AS-PATH e seria descartado.

## BGP x OSPF

| | OSPF | BGP |
|---|---|---|
| Escopo | Dentro do AS | Entre ASes |
| Tipo | Link State | Path Vector |
| Decisão | Custo | Atributos e políticas |

A convergência do BGP prioriza estabilidade e política em escala global, bem diferente da convergência rápida dos IGPs em redes internas.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| sessão parada em `Active` ou `Connect` | TCP 179 bloqueado, IP do vizinho errado ou ASN diferente do configurado | `show bgp summary`; `tcpdump port 179` |
| sessão sobe e nenhuma rota é aceita | filtro de entrada (ou, no FRR, falta de política com `ebgp-requires-policy`) | `show bgp neighbor X received-routes` com soft-reconfiguration |
| tráfego sai pelo link errado | LOCAL_PREF ou weight sobrepondo o AS-PATH | `show bgp ipv4 unicast <prefixo>` mostra o motivo do `best` |
| seu prefixo some da internet ou aparece vindo de outro AS | vazamento de rota ou sequestro de prefixo (*hijack*) | looking glasses públicos, RPKI (ROA do prefixo) |
| rota alterna o tempo todo (*flapping*) | link instável derrubando a sessão | `Up/Down` resetando no `show bgp summary`; logs do vizinho |

## Teste seu entendimento

<details>
<summary>No laboratório, por que o <code>r1</code> escolheu o caminho <code>65003</code> antes da route-map?</summary>
<p>Porque os dois caminhos tinham o mesmo LOCAL_PREF (100, o padrão) e, nesse caso, o critério seguinte é o tamanho do AS-PATH. O caminho direto tinha um AS; o outro, dois.</p>
</details>

<details>
<summary>Como o BGP evita que um anúncio fique dando voltas entre ASes?</summary>
<p>Cada AS acrescenta o próprio número ao AS-PATH ao repassar uma rota, e descarta qualquer rota que chegue com o próprio número no caminho. Um anúncio nunca volta a um AS por onde já passou.</p>
</details>

<details>
<summary>Para que serve o LOCAL_PREF, e quem enxerga esse valor?</summary>
<p>Para escolher por qual saída o seu AS envia o tráfego a um destino. Ele só circula entre os roteadores do mesmo AS (iBGP) e nunca é enviado a vizinhos externos.</p>
</details>
