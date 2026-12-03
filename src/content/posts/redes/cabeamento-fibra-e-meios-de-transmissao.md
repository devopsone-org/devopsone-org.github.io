---
title: "Cabeamento, fibra óptica e meios de transmissão"
description: "Cobre, fibra e sem fio: as três formas físicas de fazer bits chegarem de um ponto a outro."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/redes-fundamentos-topologias-e-tipos]
related: [redes/wifi-ieee-802-11]
fontes:
  - { titulo: "Wikipedia: Cabo de par trançado", url: "https://pt.wikipedia.org/wiki/Cabo_de_par_tran%C3%A7ado" }
  - { titulo: "Wikipedia: Fibra óptica", url: "https://pt.wikipedia.org/wiki/Fibra_%C3%B3ptica" }
  - { titulo: "Wikipedia: 10 Gigabit Ethernet", url: "https://en.wikipedia.org/wiki/10_Gigabit_Ethernet" }
---

![Comparação animada entre par trançado Cat 6A, fibra multimodo OM4 e fibra monomodo OS2: 10 Gbit/s até 100 m, cerca de 400 m e 10 km ou mais; o cobre sofre interferência eletromagnética e as fibras são imunes; só o cobre leva energia por PoE; o cobre tem o menor custo de porta](./img/meios-transmissao.gif)

## Em 30 segundos

- **Par trançado** (cobre) é barato, leva energia (PoE) e cobre até **100 m** por lance. É o padrão do rack até a mesa.
- **Fibra** usa luz: imune a interferência elétrica e com alcance de centenas de metros (**multimodo**) a dezenas de quilômetros (**monomodo**).
- Problema físico quase nunca derruba o link de vez. O sintoma típico é **erro de CRC, retransmissão e lentidão**, ou um link que negocia velocidade menor.

## Os três meios

```
Cobre (par trançado)   Fibra óptica   Sem fio
```

- **Cobre**: econômico, base da Ethernet cabeada tradicional.
- **Fibra**: alta capacidade e distância.
- **Sem fio**: mobilidade, sem cabeamento físico.

## Par trançado

Cabo composto por pares de cobre trançados para reduzir interferência, muito usado em Ethernet.

- **UTP**: sem blindagem adicional.
- **STP/FTP**: possuem mecanismos de blindagem adicionais.

### Categorias

| Categoria | Velocidade | Distância |
|---|---|---|
| Cat 5e | até 1 Gbps | até 100m |
| Cat 6 | até 1 Gbps (10 Gbps em distâncias menores) | até 100m |
| Cat 6A | até 10 Gbps | até 100m |
| Cat 7/8 | até 10 Gbps ou mais | — |

Categoria maior suporta características superiores dentro das condições especificadas. Não é um multiplicador universal automático em qualquer cenário.

### Conector RJ-45

Nome popular do conector modular associado ao par trançado Ethernet. Tecnicamente existem nomenclaturas mais específicas, mas "RJ-45" é o termo comum no dia a dia.

### T568A x T568B e cabo direto x crossover

Padrões de pinagem, diferindo na posição dos pares verde e laranja.

- **Cabo direto**: mesma pinagem nas duas pontas.
- **Crossover**: pares TX/RX cruzados.

Equipamentos modernos frequentemente suportam **Auto-MDI/MDIX**, reduzindo a necessidade de escolha manual entre os dois tipos de cabo.

## Fibra óptica

Utiliza luz, em vez de sinal elétrico. Vantagens: alta capacidade, grande alcance, imunidade a interferência eletromagnética, menor atenuação em longas distâncias.

- **Multimodo (MMF)**: núcleo maior, múltiplos modos de propagação, geralmente distâncias menores que monomodo, fontes comuns LED/VCSEL.
- **Monomodo (SMF)**: núcleo menor, propagação em um único modo, adequado para longas distâncias, fonte comum laser.

### Conectores e transceivers

- **Conectores comuns**: LC, SC.
- **Transceiver**: módulo que converte sinal elétrico/óptico (exemplos: SFP, SFP+, QSFP).
- **Atenuação**: perda de potência do sinal ao longo do meio, medida em dB. Fibra é imune a EMI, mas ainda sofre atenuação por distância.

## Na prática: o que um cabo ruim faz com o TCP

Um cabo com um par danificado, um conector mal crimpado ou uma fibra suja não costumam derrubar o link: corrompem alguns bits. A placa de rede descarta o quadro com erro no FCS, e quem percebe é o TCP, que retransmite. No laboratório, um enlace foi simulado com o `tc netem` (100 Mbit/s, 5 ms de atraso), primeiro limpo e depois corrompendo 2% dos pacotes:

```console
# tc qdisc replace dev eth0 root netem delay 5ms rate 100mbit corrupt 0%
$ curl -so /dev/null -w "%{time_total}s, %{speed_download} B/s\n" http://10.9.0.2/grande.bin
0.483976s, 10834187 B/s

# tc qdisc replace dev eth0 root netem delay 5ms rate 100mbit corrupt 2%
$ curl -so /dev/null -w "%{time_total}s, %{speed_download} B/s\n" http://10.9.0.2/grande.bin
1.635304s, 3206175 B/s
$ nstat TcpRetransSegs            # no servidor
TcpRetransSegs                  18
$ nstat -az TcpInCsumErrors       # no cliente
TcpInCsumErrors                 9
```

O mesmo arquivo de 5 MB levou mais de três vezes mais tempo: de 87 para 26 Mbit/s. O link continuou "UP" o tempo todo, e o ping continuaria respondendo. Cada pacote perdido faz o TCP reduzir a janela de congestionamento, como se a rede estivesse cheia, e é isso que derruba a vazão muito além dos 2%.

Num caso real, o `netem` não entra, mas os contadores sim. São eles que denunciam a camada física:

```console
$ ip -s link show eth0
    RX:  bytes packets errors dropped  missed   mcast
          2166      27      0       0       0       0
    TX:  bytes packets errors dropped carrier collsns
          2600      33      0       0       0       0
$ ethtool eth0 | grep -E "Speed|Duplex|Auto-negotiation"
	Speed: 10000Mb/s
	Duplex: Full
	Auto-negotiation: off
```

Em placas físicas, `errors` de recepção subindo (e `rx_crc_errors` no `ethtool -S`) apontam para cabo ou conector. `Speed: 100Mb/s` num link que deveria ser de 1 Gbit/s é o sinal clássico de um par rompido: o 100BASE-TX usa só dois dos quatro pares e continua funcionando, mais devagar. A saída acima é de uma interface virtual do laboratório, por isso velocidade fixa e sem autonegociação.

### Exercício resolvido: orçamento de potência de uma fibra

Um enlace de fibra monomodo de 8 km liga dois prédios. Valores típicos de datasheet:

- transceiver: potência de saída −3 dBm, sensibilidade do receptor −14 dBm;
- fibra OS2 em 1310 nm: 0,35 dB/km;
- dois conectores (0,5 dB cada) e quatro emendas por fusão (0,1 dB cada).

O orçamento disponível é a diferença entre o que sai e o mínimo que o receptor aceita: −3 − (−14) = **11 dB**. As perdas:

| Item | Cálculo | Perda |
|---|---|---|
| fibra | 8 km × 0,35 dB/km | 2,8 dB |
| conectores | 2 × 0,5 dB | 1,0 dB |
| emendas | 4 × 0,1 dB | 0,4 dB |
| margem de segurança | envelhecimento, manutenção | 3,0 dB |
| **total** | | **7,2 dB** |

Sobram 3,8 dB: o enlace fecha com folga. O receptor deve ler algo como −3 − 4,2 = −7,2 dBm (sem contar a margem), e é esse número que se confere depois da instalação com `ethtool -m` ou `show interfaces transceiver`: se a leitura for muito pior que a calculada, há conector sujo ou emenda ruim no caminho.

## Sem fio

Transmite via ondas eletromagnéticas. Vantagens: mobilidade e implantação flexível. Desafios: interferência, alcance, segurança, compartilhamento do meio.

## Simplex, Half-Duplex e Full-Duplex

- **Simplex**: uma direção apenas.
- **Half-Duplex**: ambas as direções, não simultaneamente.
- **Full-Duplex**: ambas as direções simultaneamente.

## PoE (Power over Ethernet)

Permite enviar energia elétrica e dados pelo mesmo cabeamento Ethernet compatível. É usado em access points, câmeras IP e telefones VoIP.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| link de 1 Gbit/s negocia 100 Mbit/s | um par rompido ou mal crimpado | `ethtool eth0` (Speed); testador de cabo |
| `errors` ou CRC subindo, transferências lentas | cabo danificado, emenda ruim, interferência | `ip -s link`, `ethtool -S` (rx_crc_errors) |
| link de fibra não sobe | fibras de TX e RX invertidas, transceivers incompatíveis (multimodo x monomodo) | luz no conector, `ethtool -m` (potência recebida) |
| fibra sobe e cai, com muitos erros | conector sujo ou potência perto do limite do receptor | potência recebida comparada à sensibilidade do transceiver |
| colisões e lentidão num link "full duplex" | duplex mismatch: um lado forçado, o outro em autonegociação | `ethtool` nos dois lados; contadores de late collision no switch |

## Teste seu entendimento

<details>
<summary>No laboratório, 2% de pacotes corrompidos reduziram a vazão em cerca de 70%. Por quê?</summary>
<p>Porque o TCP interpreta perda como congestionamento e reduz a janela a cada pacote perdido, além de esperar as retransmissões. A vazão cai muito mais do que a proporção de pacotes perdidos.</p>
</details>

<details>
<summary>Um link de cobre que deveria ser de 1 Gbit/s aparece como 100 Mbit/s. Qual o suspeito número um?</summary>
<p>O cabo: Gigabit Ethernet precisa dos quatro pares, e o 100BASE-TX funciona com dois. Com um par rompido ou mal crimpado, as placas negociam a velocidade menor e o link continua funcionando.</p>
</details>

<details>
<summary>Orçamento de 11 dB e perdas calculadas de 9 dB, já com a margem. O enlace fecha?</summary>
<p>Fecha, com 2 dB de folga. Se a conta passasse do orçamento, seria preciso um transceiver de maior alcance, menos conectores e emendas, ou uma fibra de menor atenuação.</p>
</details>
