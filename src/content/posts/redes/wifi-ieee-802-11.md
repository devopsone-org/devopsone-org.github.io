---
title: "Wi-Fi: IEEE 802.11, frequências e conceitos"
description: "Fundamentos do Wi-Fi (IEEE 802.11): bandas de frequência, padrões e como os dispositivos evitam colisão."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/ethernet-mac-e-switches]
related: [redes/seguranca-wifi-wep-wpa-wpa2-wpa3, redes/cabeamento-fibra-e-meios-de-transmissao]
fontes:
  - { titulo: "Wikipedia: List of WLAN channels", url: "https://en.wikipedia.org/wiki/List_of_WLAN_channels" }
  - { titulo: "Wikipedia: IEEE 802.11", url: "https://pt.wikipedia.org/wiki/IEEE_802.11" }
  - { titulo: "Wikipedia: Wi-Fi 6", url: "https://en.wikipedia.org/wiki/Wi-Fi_6" }
---

![Comparação animada das bandas de Wi-Fi: 2,4 GHz tem só 3 canais sem sobreposição, melhor alcance, interferência alta e atende todos os clientes; 5 GHz tem cerca de 25 canais; 6 GHz tem até 59 canais de 20 MHz, menor alcance, pouca interferência e só clientes novos](./img/wifi-bandas.gif)

## Em 30 segundos

- Wi-Fi é a família **IEEE 802.11**. Clientes se associam a um **access point** (AP), que liga a rede sem fio à cabeada, e cada rede é identificada pelo **SSID**.
- Frequência mais alta dá **mais canais** e menos interferência, com **menos alcance**. Em 2,4 GHz só existem três canais que não se sobrepõem: **1, 6 e 11**.
- O meio é compartilhado: só um dispositivo transmite por vez em cada canal (**CSMA/CA**). Mais clientes e mais redes no mesmo canal significam mais espera, não só sinal mais fraco.

## O que é Wi-Fi

Tecnologia de rede local sem fio baseada nos padrões da família **IEEE 802.11**.

```
Notebook/Smartphone ⇢ Access Point (AP) → Rede cabeada/Internet
```

- **Access Point (AP)**: fornece conectividade sem fio a dispositivos, normalmente conectando a WLAN à infraestrutura cabeada.
- **SSID**: nome lógico da rede sem fio (ex: "REDE-TI").
- **BSSID**: identificador associado a uma célula/interface de AP, frequentemente baseado em endereço MAC.

## Bandas de frequência

- **2,4 GHz**: maior alcance relativo, maior interferência, menos canais independentes na maioria dos domínios regulatórios.
- **5 GHz**: mais canais disponíveis, maior capacidade em muitos cenários, alcance físico geralmente menor em condições equivalentes.
- **6 GHz**: usada pelas gerações mais recentes compatíveis, mais espectro disponível, exige dispositivos e regulamentação apropriados.

## Padrões e nomes comerciais

```
802.11b → 2,4 GHz    Wi-Fi 4 = 802.11n
802.11a → 5 GHz       Wi-Fi 5 = 802.11ac
802.11g → 2,4 GHz     Wi-Fi 6 = 802.11ax
802.11n → 2,4/5 GHz    Wi-Fi 6E = 802.11ax em 6 GHz
802.11ac → 5 GHz
802.11ax → 2,4/5 GHz e extensão Wi-Fi 6E/6 GHz
```

## Canal e interferência

Um **canal** é uma faixa específica de frequência usada para comunicação. Interferência pode ocorrer quando redes próximas usam canais sobrepostos. Em 2,4 GHz, os canais não sobrepostos mais comuns são 1, 6 e 11.

## Exercício resolvido: canais e sinal

Wi-Fi depende de rádio, e o laboratório deste blog roda em containers, sem placas sem fio. Então, em vez de saídas de comando, dois cálculos que aparecem em todo projeto de rede sem fio.

### Por que 1, 6 e 11

Em 2,4 GHz, o centro do canal *n* fica em `2407 + 5 × n` MHz, e um canal ocupa cerca de 20 MHz (22 MHz no 802.11b antigo):

| Canal | Centro | Faixa ocupada (20 MHz) |
|---|---|---|
| 1 | 2412 MHz | 2402 a 2422 |
| 3 | 2422 MHz | 2412 a 2432 |
| 6 | 2437 MHz | 2427 a 2447 |
| 11 | 2462 MHz | 2452 a 2472 |

Os canais 1 e 3 estão a apenas 10 MHz um do outro e dividem metade da faixa: um AP no canal 1 e outro no 3 se atrapalham mutuamente, e pior do que se estivessem no mesmo canal, porque aí ao menos o CSMA/CA coordenaria os dois. Entre 1 e 6 a distância é de 25 MHz, o suficiente para não haver sobreposição. A banda vai até o canal 13 (no Brasil), então cabem só três canais limpos: 1, 6 e 11. Em 5 GHz, os canais já são numerados de 4 em 4 (36, 40, 44...), cada número separado por 20 MHz, e há duas dezenas deles.

Canais mais largos (40, 80, 160 MHz) somam canais vizinhos: dobram a vazão de um AP, mas reduzem o número de canais independentes. Em 2,4 GHz, 40 MHz praticamente não cabe; em escritórios cheios de APs em 5 GHz, 20 ou 40 MHz costumam render mais no total do que 80.

### Lendo o sinal

O sinal recebido (RSSI) é medido em **dBm**, potência em escala logarítmica em relação a 1 mW. Valores são negativos, e mais perto de zero é melhor. Um notebook mede:

- sinal: −67 dBm
- ruído: −92 dBm

A **SNR** (relação sinal-ruído) é a diferença: −67 − (−92) = **25 dB**. Como referência comum de projeto, −67 dBm e SNR acima de 25 dB atendem voz e vídeo; abaixo de −75 dBm ou com SNR de 15 dB, o cliente cai para taxas baixas, e a célula inteira fica mais lenta, porque ele ocupa o ar por mais tempo para mandar os mesmos dados.

Cada 3 dB a menos é metade da potência, e cada parede pode custar de 3 a 15 dB, conforme o material. Por isso o projeto de Wi-Fi é medido no local (*site survey*), não calculado só no papel.

No Linux, com uma placa sem fio, esses números aparecem em `iw dev wlan0 link` (sinal e taxa negociada) e em `iw dev wlan0 scan` (todas as redes visíveis, com canal e sinal de cada uma).

## CSMA/CA

Wi-Fi utiliza **Carrier Sense Multiple Access with Collision Avoidance** (CSMA/CA): o dispositivo escuta o meio e tenta evitar colisões antes de transmitir.

Macete: **Wi-Fi evita** colisão (CSMA/**CA**); **Ethernet antiga compartilhada detectava** colisão (CSMA/**CD**).

## Outros conceitos

- **MIMO**: múltiplas antenas/fluxos espaciais podem aumentar capacidade e robustez.
- **OFDMA**: em gerações mais recentes, permite divisão eficiente do canal entre múltiplos usuários simultaneamente.
- **Roaming**: dispositivo pode se mover entre APs da mesma infraestrutura mantendo conectividade, conforme arquitetura e suporte da rede.
- **Modo Infrastructure**: clientes se comunicam por meio de um AP (o cenário mais comum).
- **Ad Hoc**: comunicação direta entre dispositivos, sem AP, em modelo suportado apenas em contextos específicos.

> Esconder o SSID não deixa a rede segura. É só obscuridade, não controle de acesso. A segurança vem dos protocolos do próximo post (WPA2/WPA3).

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| sinal "cheio" e a rede lenta | canal congestionado ou sobreposto com redes vizinhas | `iw dev wlan0 scan` ou app de análise: quantas redes no mesmo canal |
| clientes conectados mas com taxa muito baixa | sinal fraco ou um cliente antigo (802.11b/g) segurando a célula | taxa negociada no cliente (`iw dev wlan0 link`) e no AP |
| celular fica preso a um AP distante | cliente decide o roaming; AP com potência alta demais | sinal do AP atual vs o mais próximo; reduza a potência dos APs |
| funciona perto do AP e cai em uma sala específica | obstáculo (parede, vidro metalizado, elevador) | medição de RSSI no local |
| quedas em horários fixos | interferência de outro equipamento em 2,4 GHz (micro-ondas, câmeras) | análise de espectro; mover clientes para 5 GHz |

## Teste seu entendimento

<details>
<summary>Por que é pior colocar dois APs vizinhos nos canais 1 e 3 do que os dois no canal 1?</summary>
<p>No mesmo canal, os dois "se ouvem" e o CSMA/CA organiza a vez de cada um. Em canais parcialmente sobrepostos, um vê o outro só como ruído, sem coordenação, e as transmissões colidem e precisam ser repetidas.</p>
</details>

<details>
<summary>Sinal de −67 dBm com ruído de −90 dBm. Qual é a SNR?</summary>
<p>23 dB: a diferença entre os dois, −67 − (−90). Abaixo dos 25 dB da referência do exercício, mas ainda bom para navegação.</p>
</details>

<details>
<summary>Por que um único cliente com sinal ruim deixa a rede lenta para todos?</summary>
<p>Porque o ar é compartilhado e um só transmite por vez. Com sinal ruim, o cliente usa uma taxa baixa e leva muito mais tempo para enviar a mesma quantidade de dados, tempo em que ninguém mais transmite naquele canal.</p>
</details>
