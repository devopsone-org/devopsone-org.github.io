---
title: "MPLS: Multiprotocol Label Switching"
description: "Como rótulos evitam que cada roteador refaça a análise completa de IP a cada salto."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/roteamento-ip-estatico-e-dinamico]
related: [redes/qos-priorizacao-de-trafego, redes/sdn-e-nfv-redes-programaveis]
fontes:
  - { titulo: "Cloudflare: O que é MPLS?", url: "https://www.cloudflare.com/pt-br/learning/network-layer/what-is-mpls/" }
  - { titulo: "RFC 3031: Multiprotocol Label Switching Architecture", url: "https://datatracker.ietf.org/doc/html/rfc3031" }
  - { titulo: "Wikipedia: Multiprotocol Label Switching", url: "https://en.wikipedia.org/wiki/Multiprotocol_Label_Switching" }
---

![Fluxo animado de um pacote atravessando uma rede MPLS: o CE A entrega IP puro ao PE1, que empilha o rótulo 20; o P1 troca 20 por 35 sem olhar o IP; o P2, penúltimo salto, remove o rótulo; o PE2 faz o lookup IP e entrega ao CE B](./img/mpls-push-swap-pop.gif)

## Em 30 segundos

- No MPLS, o roteador de borda classifica o pacote uma vez e põe na frente dele um **rótulo** de 20 bits. Daí em diante, o núcleo encaminha só olhando o rótulo.
- Cada roteador troca o rótulo (**swap**) conforme a própria tabela. O rótulo tem significado só entre dois vizinhos, como uma senha de atendimento.
- O uso mais comum hoje é a **L3VPN**: vários clientes sobre o mesmo backbone, cada um numa **VRF** separada, inclusive com faixas de IP repetidas.

## O que é MPLS

Tecnologia de encaminhamento que usa **labels (rótulos)** associados a caminhos, atuando entre as camadas 2 e 3, facilitando o transporte de múltiplos protocolos.

```
Pacote IP entra → recebe LABEL → atravessa a rede MPLS → label removido → pacote IP segue ao destino
```

## Por que usar labels

Dentro do domínio MPLS, os dispositivos encaminham com base nos labels, evitando refazer toda a análise completa de IP tradicional a cada salto. Isso deixa a decisão de encaminhamento mais rápida e simples ao longo do caminho já estabelecido.

## LSP (Label Switched Path)

O caminho lógico percorrido pelos pacotes rotulados através da rede MPLS.

## Papéis dos roteadores

```
CE — PE — P — P — PE — CE
```

- **CE (Customer Edge)**: equipamento na borda do cliente.
- **PE (Provider Edge)**: roteador de borda do provedor que interage com clientes e com o domínio MPLS.
- **P (Provider Router)**: equipamento interno do provedor, no núcleo da rede.

## Operações com labels

```
Entrada → PUSH (adiciona label) → SWAP (troca por outro) → SWAP (troca de novo) → POP (remove) → Saída
```

```
IP → [20] → [35] → [80] → [ ] → IP
```

- **FEC (Forwarding Equivalence Class)**: grupo de pacotes que recebe o mesmo tratamento de encaminhamento.
- **Label Stack**: um pacote pode carregar múltiplos labels empilhados, usados para serviços e engenharia de tráfego.

## Exercício resolvido: seguindo um rótulo

O kernel Linux tem suporte a MPLS, mas depende de um módulo (`mpls_router`) que não estava disponível no ambiente do laboratório. Então, em vez de saídas de comando, um exercício com as tabelas que cada roteador teria. O pacote vai de 10.1.1.5 (atrás do CE A) para 10.2.2.7 (atrás do CE B), pelo caminho `PE1 → P1 → P2 → PE2`.

Cada roteador tem uma **LFIB** (*Label Forwarding Information Base*), que diz o que fazer com cada rótulo de entrada:

| Roteador | Entrada | Ação | Saída |
|---|---|---|---|
| PE1 | IP para 10.2.2.0/24 | push 20 | para o P1 |
| P1 | rótulo 20 | swap por 35 | para o P2 |
| P2 | rótulo 35 | pop (penúltimo salto) | para o PE2 |
| PE2 | IP para 10.2.2.0/24 | lookup IP | para o CE B |

Seguindo o pacote:

1. O **PE1** faz o único lookup IP completo do caminho dentro do provedor. O destino cai na FEC "10.2.2.0/24 via PE2", e ele empilha o rótulo 20, que o P1 anunciou para essa FEC.
2. O **P1** recebe o rótulo 20. Não abre o cabeçalho IP: consulta a LFIB pelo número 20, troca por 35 (o rótulo que o P2 anunciou para a mesma FEC) e encaminha.
3. O **P2** é o penúltimo salto (*penultimate hop popping*, PHP). Como o PE2 anunciou o rótulo especial *implicit null* (3), o P2 remove o rótulo antes de entregar, e o PE2 não precisa fazer duas consultas.
4. O **PE2** recebe IP puro e faz o lookup normal até o CE B.

Na L3VPN, o pacote leva **dois** rótulos empilhados: o de fora (transporte) é trocado pelo caminho como acima; o de dentro (serviço) só é lido pelo PE2 e diz para qual VRF, de qual cliente, o pacote vai. É por isso que dois clientes podem usar 10.1.1.0/24 ao mesmo tempo no mesmo backbone. Os rótulos são distribuídos por protocolos como LDP ou RSVP-TE, e o rótulo de serviço vem do MP-BGP.

Se o kernel tiver o módulo, o mesmo exercício pode ser montado com namespaces: `sysctl net.mpls.platform_labels=1000`, `ip route add 10.2.2.0/24 encap mpls 20 via ...` no PE1 e `ip -f mpls route add 20 as 35 via inet ...` no P1.

## MPLS VPN e VRF

Provedores podem isolar o tráfego de diferentes clientes sobre a mesma infraestrutura backbone.

```
Cliente Azul → Backbone MPLS → Cliente Verde (isolados logicamente)
```

**VRF (Virtual Routing and Forwarding)** mantém tabelas de roteamento logicamente separadas no mesmo equipamento, muito usada em MPLS L3VPN.

## MPLS não é criptografia

O isolamento lógico do MPLS **não é confidencialidade criptográfica**. Se for necessário criptografia real, é preciso combinar com mecanismos como IPsec, conforme a arquitetura exigir.

## MPLS x VPN sobre internet (IPsec)

| | MPLS VPN | VPN IPsec |
|---|---|---|
| Isolamento | Lógico no backbone do provedor | Proteção criptográfica sobre a rede IP |
| Controle | Controlado pelo provedor | Pode atravessar internet pública |

Não são mutuamente excludentes: **podem coexistir** na mesma arquitetura de rede.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| ping funciona e transferências grandes travam | MTU: cada rótulo acrescenta 4 bytes, e o núcleo não comporta | `ping -M do -s 1472` através da rede; MTU dos links do núcleo |
| traceroute pelo provedor mostra saltos com `*` ou sem resposta | roteadores P sem IP do cliente para responder ICMP, ou TTL não propagado | configuração de `ttl-propagate` no provedor |
| tráfego da VPN vai para o cliente errado | route-target importado em VRF errada | `show bgp vpnv4` e os RTs de cada VRF |
| LSP não se forma depois de uma mudança | sessão LDP caída entre dois roteadores | `show mpls ldp neighbor` |
| tráfego cai para IP puro e perde o caminho de engenharia de tráfego | túnel RSVP-TE derrubado | estado dos túneis TE |

## Teste seu entendimento

<details>
<summary>Por que o rótulo muda a cada salto em vez de ser o mesmo de ponta a ponta?</summary>
<p>Porque cada roteador escolhe os próprios rótulos e anuncia aos vizinhos. O número só precisa ser único na tabela de quem recebe, o que dispensa qualquer coordenação global.</p>
</details>

<details>
<summary>O que é o penultimate hop popping?</summary>
<p>O penúltimo roteador do caminho remove o rótulo antes de entregar ao PE de saída. Assim o PE de saída recebe IP puro e faz uma consulta só, em vez de olhar o rótulo e depois o IP.</p>
</details>

<details>
<summary>MPLS L3VPN protege o tráfego de quem tem acesso ao backbone?</summary>
<p>Não. O isolamento entre clientes é lógico, pelas VRFs e pelos rótulos, sem criptografia. Quem captura o tráfego no núcleo vê os pacotes em claro. Se for requisito, é preciso IPsec ou outra camada de criptografia por cima.</p>
</details>
