---
title: "Redes de computadores: fundamentos, topologias e tipos"
description: "Os conceitos base antes de qualquer protocolo: o que é uma rede, como os dispositivos se conectam e como o tráfego se propaga."
date: 2026-09-27
updatedDate: 2026-12-02
related: [redes/modelo-osi-7-camadas]
fontes:
  - { titulo: "Ilya Grigorik: Primer on Latency and Bandwidth (High Performance Browser Networking)", url: "https://hpbn.co/primer-on-latency-and-bandwidth/" }
  - { titulo: "Cloudflare: O que é latência?", url: "https://www.cloudflare.com/pt-br/learning/performance/glossary/what-is-latency/" }
  - { titulo: "Wikipedia: Topologia de rede", url: "https://pt.wikipedia.org/wiki/Topologia_de_rede" }
---

![Comparação animada entre dois enlaces simulados com tc netem: o enlace A tem 100 Mbit/s e RTT de 80 ms, o enlace B tem 5 Mbit/s e RTT de 2 ms; o ping é 80 ms contra 2,4 ms, um arquivo de 10 KB baixa em 0,16 s contra 0,02 s, e um arquivo de 5 MB baixa em 1,0 s contra 8,8 s](./img/banda-x-latencia.gif)

## Em 30 segundos

- Uma rede liga **hosts** que seguem os mesmos **protocolos**. Pelo alcance, ela é PAN, LAN, MAN ou WAN; pela forma de ligar os equipamentos, estrela, barramento, anel ou malha.
- Uma mensagem pode ir para um destino (**unicast**), para todos (**broadcast**), para um grupo (**multicast**) ou para o mais próximo de um grupo (**anycast**).
- **Banda** é quanto cabe por segundo; **latência** é quanto demora para chegar. Para transferências pequenas, como a maioria das requisições web, a latência pesa mais.

## O que é uma rede

Um conjunto de dispositivos capazes de se comunicar e compartilhar recursos: arquivos, impressoras, bancos de dados, acesso à internet.

```
Notebook + Smartphone + Servidor → Switch → Roteador → Internet
```

- **Host**: qualquer dispositivo que envia e recebe dados na rede (computador, servidor, smartphone, impressora IP).
- **Protocolo**: regras que definem a comunicação (IP, TCP, HTTP, DNS).

## Tipos de rede por abrangência

- **PAN (Personal Area Network)**: muito curta, entre dispositivos pessoais (ex: Bluetooth).
- **LAN (Local Area Network)**: curta distância, geralmente privada (escritório, laboratório).
- **MAN (Metropolitan Area Network)**: abrangência metropolitana (cidade).
- **WAN (Wide Area Network)**: longa distância, entre cidades e países. A internet é o exemplo máximo.

## Topologias físicas

```
Estrela        Barramento       Anel            Malha
  *               ───┬───         ○─○            *-*
 /|\               │ │ │         │   │           |X|
* * *               ─┴─┴─         ○───○           *-*
```

A Ethernet moderna usa, na prática, topologia estrela com um switch central, mesmo que logicamente pareça outra coisa.

## Formas de comunicação

- **Unicast**: de uma origem para um destino específico.
- **Broadcast**: de uma origem para todos os hosts da rede.
- **Multicast**: de uma origem para um grupo específico de destinos.
- **Anycast**: entrega ao host mais próximo dentro de um grupo (por métrica de roteamento).

## Métricas que definem qualidade de rede

- **Largura de banda (bandwidth)**: capacidade máxima teórica de dados que podem passar. Análogo à largura de uma estrada.
- **Latência**: tempo que os dados levam para chegar. Análogo ao tempo da viagem.
- **Throughput**: velocidade real de transferência de dados atingida na prática.
- **Jitter**: variação da latência ao longo do tempo. Crítico para voz e vídeo em tempo real, mesmo quando a latência média parece aceitável.

> Largura de banda alta não quer dizer latência baixa. Uma estrada mais larga não deixa a viagem mais curta, só cabe mais carro ao mesmo tempo.

## Na prática: banda e latência medidas

No laboratório, dois namespaces de rede (`cli` e `web`) foram ligados por um enlace simulado com o `tc netem`, nos dois sentidos. O enlace A tem muita banda e latência alta, como um link de longa distância; o B tem pouca banda e latência baixa. Em cada um, um ping e dois downloads com `curl`:

```console
== enlace A: 100 Mbit/s, atraso 40 ms por sentido
rtt min/avg/max/mdev = 80.085/100.134/160.184/34.669 ms
pequeno: 10240 bytes em 0.162424s
grande: 5242880 bytes em 1.012277s

== enlace B: 5 Mbit/s, atraso 1 ms por sentido
rtt min/avg/max/mdev = 2.435/9.509/30.626/12.191 ms
pequeno: 10240 bytes em 0.022996s
grande: 5242880 bytes em 8.777158s
```

O arquivo de 10 KB baixou sete vezes mais rápido no enlace "lento". Antes do primeiro byte de dados chegar, a conexão TCP precisa de uma ida e volta para abrir e outra para o pedido HTTP, e cada uma custa 80 ms no enlace A. Com 10 KB, a transferência em si é quase instantânea nos dois casos; o que sobra é esperar. Já o arquivo de 5 MB ficou oito vezes mais rápido no enlace A, porque aí o tempo de transmissão domina: 5 MB a 5 Mbit/s levam no mínimo 8,4 segundos.

Uma página web típica é feita de dezenas de requisições pequenas. É por isso que CDN (servidor mais perto, menos latência) costuma melhorar mais o carregamento de um site do que um link mais rápido.

### Jitter

Agora um enlace com atraso médio de 20 ms em cada sentido, primeiro estável e depois com variação de ±15 ms:

```console
== estável
rtt min/avg/max/mdev = 40.370/40.464/40.968/0.147 ms
== com jitter
rtt min/avg/max/mdev = 20.530/36.770/55.315/10.277 ms
```

A média até caiu um pouco, mas o `mdev` (o desvio, uma medida de jitter) foi de 0,15 para 10 ms, com pacotes chegando entre 20 e 55 ms. Para um download, isso quase não importa. Para voz, cada pacote precisa ser tocado no ritmo certo, e o aplicativo tem que segurar os pacotes num buffer do tamanho da maior variação: o jitter vira atraso.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| download grande rápido, site lento para abrir | latência alta: muitas idas e voltas pequenas | `ping` e `curl -w "%{time_connect} %{time_starttransfer}"` |
| link "de 1 Gbit/s" transfere muito menos | banda não é vazão: perda, janela TCP ou gargalo em outro ponto | `iperf3` entre os dois pontos; perda no `ping` |
| voz picotando com ping médio baixo | jitter ou perda, não latência | `mdev` do ping, ou `mtr` por alguns minutos |
| um host vê tráfego de broadcast em excesso | domínio de broadcast grande demais | `tcpdump -n broadcast or multicast`; segmentar com VLANs |
| aplicação lenta só para usuários de outra região | distância (latência física) até o servidor | ping de cada região; considerar CDN ou réplica regional |

## Teste seu entendimento

<details>
<summary>No laboratório, por que o arquivo de 10 KB baixou mais rápido no enlace de 5 Mbit/s?</summary>
<p>Porque, para um arquivo pequeno, o tempo é dominado pelas idas e voltas para abrir a conexão e fazer o pedido, e cada uma custava 80 ms no enlace A contra 2 ms no B. A transmissão dos 10 KB em si é rápida nos dois.</p>
</details>

<details>
<summary>Quantos links são necessários para ligar 6 equipamentos numa malha completa?</summary>
<p>15. Cada um dos 6 se liga aos outros 5, e cada link é contado duas vezes: 6 × 5 / 2. A fórmula geral é n × (n − 1) / 2, o que explica por que malha completa só aparece entre poucos equipamentos críticos.</p>
</details>

<details>
<summary>Qual a diferença entre broadcast e multicast?</summary>
<p>Broadcast vai para todos os hosts da rede local, queiram ou não. Multicast vai só para os hosts que entraram no grupo; os outros não recebem (ou descartam na placa de rede). Multicast escala melhor para transmitir o mesmo conteúdo a muitos destinos.</p>
</details>
