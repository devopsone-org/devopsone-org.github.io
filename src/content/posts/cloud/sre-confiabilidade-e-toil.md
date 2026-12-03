---
title: "SRE: Engenharia de Confiabilidade de Sites"
description: "Como o SRE aplica engenharia de software aos problemas de operação, e por que reduzir toil é o objetivo central."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [cloud/devops-cultura-calms-e-metricas-dora]
related: [cloud/sli-slo-sla-error-budget, cloud/observabilidade-metricas-logs-traces, cloud/incidentes-self-healing-e-postmortem-blameless]
fontes:
  - { titulo: "Google SRE Book: Eliminating Toil", url: "https://sre.google/sre-book/eliminating-toil/" }
  - { titulo: "Google SRE Book: Introduction", url: "https://sre.google/sre-book/introduction/" }
  - { titulo: "Red Hat: O que é SRE?", url: "https://www.redhat.com/pt-br/topics/devops/what-is-sre" }
---

![Métrica animada: 54% da semana de on-call foi toil, 10,1 de 18,6 horas, acima do teto de 50%; as maiores fontes foram restart manual de worker, criação de acessos, deploy à mão e alertas que se resolvem sozinhos](./img/sre-toil.gif)

## Em 30 segundos

- **SRE** trata operação como problema de engenharia: confiabilidade definida em números (SLOs), medida e melhorada com código.
- **Toil** é o trabalho manual, repetitivo e automatizável que cresce junto com o sistema. A regra do Google é manter o toil abaixo de **50%** do tempo de cada SRE.
- Para reduzir toil, primeiro é preciso **medir**. Uma planilha de uma semana já mostra qual tarefa automatizar primeiro.

## O que é SRE

**Site Reliability Engineering** nasceu no Google, em 2003, com a ideia de colocar engenheiros de software para operar sistemas. Combina automação, observabilidade, resposta a incidentes e gestão de capacidade.

DevOps é a cultura e os princípios: colaboração, automação, feedback rápido. SRE é uma forma concreta de praticar essas ideias, com foco em confiabilidade e ferramentas próprias:

| Prática SRE | O que resolve |
|---|---|
| [[sli-slo-sla-error-budget|SLI, SLO e error budget]] | quanto de falha é aceitável, e quando parar de lançar |
| Limite de toil | impede que a equipe vire só operação manual |
| Postmortem sem culpa | aprender com incidentes sem esconder erros |
| On-call sustentável | poucos alertas, todos acionáveis |

## Toil: o que é e o que não é

Toil não é qualquer trabalho chato. O livro de SRE do Google o define por cinco características:

| Característica | Exemplo |
|---|---|
| Manual | alguém precisa rodar o comando |
| Repetitivo | a mesma correção toda semana |
| Automatizável | um script ou um health check resolveria |
| Sem valor duradouro | depois de feito, o sistema não fica melhor |
| Cresce com o sistema | 2× mais servidores, 2× mais trabalho |

Reunião, planejamento e postmortem são trabalho de overhead, não toil. Escrever a automação que elimina um restart manual é engenharia, mesmo que pareça operação.

## Na prática: medindo uma semana

Uma semana de on-call de exemplo, anotada numa planilha simples:

```csv
tarefa,tipo,vezes,minutos_cada
reiniciar worker de fila travado,toil,9,15
liberar espaço em disco nos nós,toil,4,25
criar usuário e acessos para novo dev,toil,3,40
renovar certificado manualmente,toil,1,60
aprovar e aplicar deploy fora do pipeline,toil,6,20
responder alerta que se resolve sozinho,toil,14,5
automação do restart com health check,engenharia,1,240
revisão de arquitetura do serviço de pagamento,engenharia,1,180
postmortem do incidente de terça,engenharia,1,90
```

Um script de 15 linhas soma tudo:

```python
import csv
from collections import defaultdict
horas = defaultdict(float)
toil = []
for l in csv.DictReader(open("semana.csv")):
    h = int(l["vezes"]) * int(l["minutos_cada"]) / 60
    horas[l["tipo"]] += h
    if l["tipo"] == "toil":
        toil.append((h, l["tarefa"], l["vezes"]))
total = sum(horas.values())
for tipo, h in horas.items():
    print(f"{tipo:11s} {h:5.1f} h  {h/total:4.0%}")
print("\nmaiores fontes de toil:")
for h, t, v in sorted(toil, reverse=True)[:3]:
    print(f"  {h:4.1f} h  {t} ({v}x)")
```

```console
$ python3 toil.py
toil         10.1 h   54%
engenharia    8.5 h   46%

maiores fontes de toil:
   2.2 h  reiniciar worker de fila travado (9x)
   2.0 h  criar usuário e acessos para novo dev (3x)
   2.0 h  aprovar e aplicar deploy fora do pipeline (6x)
```

Acima do teto. E o resultado já ordena o trabalho: o restart do worker vira um health check com reinício automático (um [[probes-e-resource-limits|liveness probe]], se roda no Kubernetes); a criação de acessos vira um fluxo self-service; o deploy manual vai para o pipeline. Os 14 alertas que se resolvem sozinhos nem precisam de automação: precisam ser apagados ou ter o limiar revisto.

A conta de quando automatizar é simples: se a tarefa leva 15 minutos e acontece 9 vezes por semana, são cerca de 117 horas por ano. Uma automação de um dia se paga em poucas semanas.

## Cultura sem culpa

- **Blameless postmortem**: entender causas, linha do tempo e ações preventivas, sem apontar culpados. Pessoas que não têm medo de punição reportam problemas mais cedo.
- **Graceful degradation**: reduzir funcionalidade em vez de cair inteiro. A recomendação de produto indisponível não deveria derrubar o checkout.

## Práticas operacionais

- **Runbooks**: o passo a passo de incidentes conhecidos. Um runbook que é seguido sempre igual é candidato a virar automação.
- **On-call sustentável**: todo alerta precisa exigir uma ação humana. Alerta que se resolve sozinho gera fadiga e treina a equipe a ignorar o pager.
- **Remediação automática**: reiniciar uma instância que falhou no health check, com limites claros para não esconder um problema que está piorando.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| equipe sem tempo para nenhum projeto | toil acima de 50% | uma semana de anotação, como no exemplo |
| pager toca e ninguém age | alertas não acionáveis | % de alertas com ação no último mês |
| mesmo incidente todo mês | postmortem sem ação concluída | status das ações dos postmortems |
| "SRE" virou o novo time de operações | sem limite de toil nem error budget | quem é acionado e o que faz no plantão |
| automação que ninguém entende quebra em silêncio | remediação sem alerta nem limite | log de execuções da automação |

## Teste seu entendimento

<details>
<summary>Escrever o script que reinicia automaticamente um serviço travado é toil?</summary>
<p>Não. É engenharia: o trabalho tem valor duradouro e reduz o toil futuro. Toil é reiniciar o serviço à mão toda vez que ele trava.</p>
</details>

<details>
<summary>Por que um alerta que se resolve sozinho é um problema, se não causa dano?</summary>
<p>Porque consome atenção e ensina a equipe a ignorar o pager. Quando um alerta real chega, a reação é mais lenta. Alerta sem ação humana necessária deve ser removido ou recalibrado.</p>
</details>

<details>
<summary>Qual tarefa da semana do exemplo vale automatizar primeiro?</summary>
<p>O restart manual do worker: é a que mais consome tempo e a mais repetida (9 vezes). Um health check com reinício automático elimina a tarefa, e a investigação da causa do travamento entra como engenharia.</p>
</details>
