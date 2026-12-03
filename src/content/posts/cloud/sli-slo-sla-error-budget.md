---
title: "SLI, SLO, SLA e Error Budget: medindo confiabilidade"
description: "Como transformar 'o sistema está bom' em números concretos que orientam decisões de engenharia."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [cloud/sre-confiabilidade-e-toil]
related: [cloud/observabilidade-metricas-logs-traces, cloud/incidentes-self-healing-e-postmortem-blameless]
fontes:
  - { titulo: "Google SRE Book: Service Level Objectives", url: "https://sre.google/sre-book/service-level-objectives/" }
  - { titulo: "Google SRE Workbook: Alerting on SLOs", url: "https://sre.google/workbook/alerting-on-slos/" }
  - { titulo: "Google Cloud Blog: SRE fundamentals, SLIs, SLAs and SLOs", url: "https://cloud.google.com/blog/products/devops-sre/sre-fundamentals-slis-slas-and-slos" }
---

![Animação de métrica: o número 43,2 minutos sobe na tela como a falha permitida em 30 dias com SLO de 99,9%; uma barra mostra 62% do error budget consumido, abaixo da linha de alerta de 80% que congela releases; embaixo, 7h12 para 99%, 43 min para 99,9% e 4min19s para 99,99%](./img/slo-error-budget.gif)

## Em 30 segundos

- **SLI** é o que você mede, **SLO** é a meta interna, **SLA** é o contrato com o cliente.
- O **error budget** é a falha que o SLO permite. Com 99,9% em 30 dias, são 43,2 minutos.
- O valor do budget está na decisão que ele provoca: sobrou, dá para arriscar mais; acabou, o foco vira estabilidade.

## As quatro siglas

- **SLI (Service Level Indicator)**: o que você está medindo. Exemplo: percentual de requisições HTTP bem-sucedidas.
- **SLO (Service Level Objective)**: a meta interna para o SLI. Exemplo: 99,9% das requisições bem-sucedidas em 30 dias.
- **Error Budget**: a falha permitida pelo SLO. `Error Budget = 100% - SLO`. Com SLO de 99,9%, o orçamento de erro é 0,1%.
- **SLA (Service Level Agreement)**: o compromisso formal com o cliente, com consequências contratuais (créditos, multas) se não for cumprido. O SLA costuma ser mais frouxo que o SLO interno, o que dá margem antes de violar o contrato.

Um bom SLI é uma razão entre eventos bons e eventos válidos:

```
SLI de disponibilidade = requisições sem erro 5xx / total de requisições
SLI de latência        = requisições abaixo de 300 ms / total de requisições
```

Escrito assim, o SLI vai de 0% a 100% e conversa direto com o SLO.

## O que 99,9% significa na prática

| SLO | Error budget em 30 dias |
|---|---|
| 99% | 432 min (7h12) |
| 99,5% | 216 min (3h36) |
| 99,9% | 43,2 min |
| 99,95% | 21,6 min |
| 99,99% | 4,3 min (4min19s) |

Cada "nove" a mais divide o budget por dez e custa desproporcionalmente mais em engenharia: redundância entre zonas, deploys mais lentos, plantão mais pesado. Com 99,99%, um único deploy ruim de cinco minutos estoura o mês. Daí a importância de escolher um SLO realista para o negócio, e não o número mais alto possível.

## Por que ter um error budget

Sem uma margem de falha definida, toda mudança parece arriscada e o time trava em excesso de cautela. O error budget formaliza o equilíbrio entre velocidade e estabilidade, e funciona melhor quando vira uma política combinada antes:

| Budget restante | O que o time faz |
|---|---|
| acima de 50% | entrega normal, pode experimentar |
| entre 20% e 50% | atenção: deploys menores, revisão de riscos |
| abaixo de 20% | só mudanças de baixo risco |
| esgotado | congela releases de features; o trabalho vai para confiabilidade |

O ponto importante é que a regra foi acordada com produto e negócio antes do incidente. Assim, congelar releases não é uma decisão no calor do momento.

## Burn rate: alertar no ritmo, não no valor

Esperar o budget acabar para alertar é tarde demais. O que importa é a **velocidade** com que ele está sendo consumido, o *burn rate*:

```
burn rate = taxa de erro atual / taxa de erro permitida pelo SLO
```

Com burn rate 1, o budget acaba exatamente no fim dos 30 dias. Com 14,4, ele consome 2% do budget em uma hora e acaba em pouco mais de dois dias. O padrão do livro *The Site Reliability Workbook*, do Google, é alertar em janelas múltiplas:

| Burn rate | Janela longa | Janela curta | Ação |
|---|---|---|---|
| 14,4 | 1 h | 5 min | página o plantão |
| 6 | 6 h | 30 min | página o plantão |
| 1 | 3 dias | 6 h | abre ticket |

A janela curta confirma que o problema ainda está acontecendo, o que evita alertas sobre algo que já passou.

## Na prática: o SLO em PromQL

Supondo uma métrica `http_requests_total` com o label `code`, o SLI de disponibilidade nos últimos 30 dias fica assim:

```promql
sum(rate(http_requests_total{job="api", code!~"5.."}[30d]))
/
sum(rate(http_requests_total{job="api"}[30d]))
```

E o alerta de burn rate rápido, para um SLO de 99,9%:

```promql
(
  sum(rate(http_requests_total{job="api", code=~"5.."}[1h]))
  / sum(rate(http_requests_total{job="api"}[1h]))
) > (14.4 * 0.001)
and
(
  sum(rate(http_requests_total{job="api", code=~"5.."}[5m]))
  / sum(rate(http_requests_total{job="api"}[5m]))
) > (14.4 * 0.001)
```

Escrever essas regras à mão para cada serviço vira toil rápido. Ferramentas como [Sloth](https://sloth.dev/) e [Pyrra](https://github.com/pyrra-dev/pyrra) geram as recording rules e os alertas a partir de uma definição curta de SLO em YAML.

Para conferir a tabela de minutos do início, um cálculo de bolso no terminal:

```console
$ for slo in 99 99.9 99.99; do
    awk -v s=$slo 'BEGIN{printf "%-6s %6.1f min\n", s"%", (100-s)/100*30*24*60}'
  done
99%     432.0 min
99.9%    43.2 min
99.99%    4.3 min
```

## Cuidados ao definir SLOs

- **Latência por percentil, não por média**: uma média de 200 ms pode esconder 5% dos usuários esperando 3 segundos. `p95` e `p99` mostram a cauda da distribuição.
- **Meça o que o usuário sente**: CPU estável não significa que o checkout está funcionando. Prefira medir no load balancer ou no cliente, e não só no servidor.
- **Considere as dependências**: um serviço não consegue ser mais disponível que o banco do qual depende sem cache ou degradação controlada.
- **Comece com poucos SLOs**: um de disponibilidade e um de latência por jornada importante (login, checkout) já mudam a conversa.

100% de disponibilidade é caro e quase sempre irreal: o usuário nem perceberia, porque a rede dele e o celular dele já falham mais que isso. A meta é uma confiabilidade suficiente para o negócio, com uma margem conhecida para poder mudar as coisas.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| SLO sempre em 100%, mas os usuários reclamam | SLI medido no lugar errado (só no servidor, ou só em health check) | compare com a taxa de erro no load balancer ou no cliente |
| alerta de error budget dispara toda hora e ninguém age | alerta por valor instantâneo, sem burn rate | revise as regras: janelas longa e curta, como no burn rate multijanela |
| budget estourado e o time continua lançando mudanças | política do error budget não combinada com produto | existe um acordo escrito do que acontece quando o budget acaba? |
| SLI de latência ótimo com usuários lentos | média, ou percentil sobre poucas requisições | use p95/p99 e confira o volume de requisições da janela |
| SLO de 99,99% que nunca é cumprido | meta acima do que as dependências entregam | disponibilidade composta das dependências (banco, DNS, provedor) |

## Teste seu entendimento

<details>
<summary>O SLO é 99,9% em 30 dias e um incidente derrubou o serviço por 30 minutos. Quanto sobrou do budget?</summary>
<p>13,2 minutos, ou cerca de 30% dos 43,2 minutos. Pela política da tabela acima, o time entra na faixa de atenção e só faz mudanças de baixo risco.</p>
</details>

<details>
<summary>O SLA com o cliente é 99,5% e o SLO interno é 99,9%. Por que não usar o mesmo número?</summary>
<p>O SLO mais apertado é o alarme antecipado. O time reage quando o SLO é violado, ainda longe do ponto em que o contrato gera multa.</p>
</details>

<details>
<summary>Por que alertar pelo burn rate em vez de "taxa de erro acima de 1%"?</summary>
<p>Um limite fixo ignora o SLO e a duração. O burn rate diz quanto do budget está sendo gasto e com que pressa: 1% de erro por 5 minutos é irrelevante para um SLO de 99%, e grave para um de 99,99%.</p>
</details>
