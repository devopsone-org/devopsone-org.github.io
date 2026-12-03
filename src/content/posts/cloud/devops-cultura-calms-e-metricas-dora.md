---
title: "DevOps: cultura, automação e as métricas DORA"
description: "O que é DevOps, o modelo CALMS e as quatro métricas DORA para medir entrega."
date: 2026-09-27
updatedDate: 2026-12-02
related: [cloud/sre-confiabilidade-e-toil, ci-cd/integracao-entrega-e-implantacao-continuas, cloud/incidentes-self-healing-e-postmortem-blameless]
fontes:
  - { titulo: "DORA: as métricas de entrega de software", url: "https://dora.dev/guides/dora-metrics-four-keys/" }
  - { titulo: "Atlassian: O que é DevOps?", url: "https://www.atlassian.com/br/devops" }
  - { titulo: "Google Cloud Blog: Using the Four Keys to measure your DevOps performance", url: "https://cloud.google.com/blog/products/devops-sre/using-the-four-keys-to-measure-your-devops-performance" }
---

![Animação de métricas DORA de um time: lead time de 47 minutos do commit à produção; a barra de change failure rate está em 4%, abaixo do limite de atenção de 15%; embaixo, deploys várias vezes ao dia, 47 minutos de lead time, 4% de falha por mudança e recuperação em menos de uma hora](./img/dora-metricas.gif)

## Em 30 segundos

- DevOps parte de uma aposta: dá para mudar rápido **e** com estabilidade, desde que as mudanças sejam pequenas, automatizadas e observadas.
- As métricas **DORA** medem as duas coisas juntas. Duas de velocidade (frequência de deploy, lead time) e duas de estabilidade (taxa de falha, tempo de recuperação).
- A pesquisa mostra que velocidade e estabilidade andam juntas: os times que entregam mais rápido também são os que quebram menos.

## O problema que o DevOps resolve

Tradicionalmente, desenvolvimento é cobrado por mudar e operações é cobrada por estabilidade. Com metas opostas, cada lado protege a sua: operações cria janelas de mudança e aprovações, desenvolvimento acumula mudanças até a próxima janela, e o deploy grande e raro vira exatamente o evento arriscado que todos queriam evitar.

**DevOps** junta os dois lados num objetivo comum ao longo de todo o ciclo (plan, code, build, test, release, deploy, operate, monitor) e troca o controle por aprovação pelo controle por automação e feedback rápido.

## CALMS: o framework por trás da cultura

- **Culture**: colaboração e responsabilidade compartilhada, sem silos entre times.
- **Automation**: builds, testes, deploy e infraestrutura como código, reduzindo trabalho manual repetitivo.
- **Lean**: reduzir desperdício, lotes pequenos, fluxo contínuo em vez de grandes releases.
- **Measurement**: medir desempenho, qualidade e disponibilidade para decidir com dados.
- **Sharing**: compartilhar conhecimento e aprendizado entre times.

A ordem não é acaso. Comprar uma ferramenta de CI (Automation) sem mudar como os times colaboram (Culture) produz um pipeline automatizado alimentado por branches que vivem um mês.

## As métricas DORA

O programa DevOps Research and Assessment (DORA), hoje no Google, pesquisa há mais de dez anos milhares de times e identificou métricas que se correlacionam com o desempenho de entrega e com resultados de negócio:

| Métrica | Pergunta | Mede |
|---|---|---|
| **Deployment frequency** | com que frequência vamos para produção? | velocidade |
| **Lead time for changes** | quanto tempo do commit até a produção? | velocidade |
| **Change failure rate** | que fração dos deploys causa falha em produção? | estabilidade |
| **Failed deployment recovery time** | quanto tempo para recuperar depois de um deploy que falhou? | estabilidade |

A última se chamava *time to restore service* (ou MTTR). No relatório de 2024, o DORA mudou o nome para deixar claro que ela mede a recuperação de falhas causadas por mudanças, não de qualquer incidente (uma queda do provedor de nuvem não entra). O mesmo relatório passou a acompanhar uma quinta métrica, a **rework rate**: a fração de deploys que não foram planejados, feitos só para corrigir um problema em produção.

Times de elite fazem deploy sob demanda, várias vezes ao dia, com lead time de menos de um dia e recuperação em menos de uma hora. Não porque escrevem código perfeito, mas porque cada mudança é pequena: fácil de revisar, de testar e de reverter.

## Na prática: frequência e lead time a partir do Git

Se cada deploy em produção gera uma tag (`deploy-001`, `deploy-002`...), o Git já tem os dados das duas métricas de velocidade. O lead time de um commit é o tempo entre ele e a tag do deploy que o levou para produção:

```bash
#!/usr/bin/env bash
# dora.sh: frequência de deploy e lead time a partir de tags deploy-*
set -euo pipefail
tags=$(git tag -l 'deploy-*' --sort=creatordate)
anterior=""; leads=()
for tag in $tags; do
  t_deploy=$(git for-each-ref --format='%(creatordate:unix)' "refs/tags/$tag")
  intervalo=${anterior:+$anterior..}$tag
  for t_commit in $(git log --format=%at "$intervalo"); do
    leads+=($(( (t_deploy - t_commit) / 60 )))
  done
  anterior=$tag
done
n=$(echo "$tags" | wc -w)
primeiro=$(git for-each-ref --sort=creatordate --format='%(creatordate:unix)' 'refs/tags/deploy-*' | head -1)
ultimo=$(git for-each-ref --sort=creatordate --format='%(creatordate:unix)' 'refs/tags/deploy-*' | tail -1)
dias=$(( (ultimo - primeiro) / 86400 + 1 ))
mediana=$(printf '%s\n' "${leads[@]}" | sort -n | awk '{a[NR]=$1} END {print (NR%2 ? a[(NR+1)/2] : (a[NR/2]+a[NR/2+1])/2)}')
echo "deploys: $n em $dias dias ($(awk "BEGIN {printf \"%.1f\", $n/$dias}") por dia)"
echo "commits: ${#leads[@]}"
echo "lead time (mediana): $mediana min"
```

Num repositório de exemplo com três dias de trabalho:

```console
$ git log --oneline --decorate
455f94f (HEAD -> main, tag: deploy-005) fix: pix timeout
2300dfc (tag: deploy-004) feat: pix
3b19b71 (tag: deploy-003) test: checkout
aac319e refactor: checkout
9c2d19f (tag: deploy-002) feat: cupom
f25fe7e (tag: deploy-001) fix: frete
78e448d feat: carrinho

$ ./dora.sh
deploys: 5 em 3 dias (1.7 por dia)
commits: 7
lead time (mediana): 45 min
```

A mediana importa mais que a média: um commit esquecido numa branch por duas semanas distorce a média e esconde o comportamento normal do time.

As métricas de estabilidade precisam de outra fonte, o registro de incidentes. No exemplo, o `deploy-005` corrigiu um timeout introduzido pelo `deploy-004`. Se esse timeout afetou usuários, o 004 conta como falha (1 de 5 deploys, 20% de change failure rate), os 43 minutos entre os dois deploys são o recovery time, e o 005 entra na rework rate. Portais de desenvolvedor como o Backstage, com plugins de DORA, e as próprias plataformas de CI/CD cruzam o pipeline com o sistema de incidentes para calcular isso automaticamente.

## Práticas que sustentam a cultura

- **Small batches**: mudanças pequenas são mais fáceis de revisar, testar e reverter. É a prática que mais move as quatro métricas ao mesmo tempo.
- **Everything as code**: infraestrutura, políticas e pipelines versionados como o próprio código da aplicação.
- **You build it, you run it**: quem desenvolve também opera, o que aproxima a equipe das consequências reais de suas decisões técnicas.
- **Blameless postmortem**: analisar incidentes focando em sistema e processo, não em quem errou. Isso é o que faz as pessoas reportarem problemas cedo em vez de escondê-los.

DevOps também não quer dizer acabar com especialistas ou colocar os devs para fazer todo o trabalho de operações. A Platform Engineering existe justamente para dar a esses times ferramentas de autoatendimento, em vez de cada um montar a própria esteira de CI/CD.

## Quando dá errado

| Sinal | Problema | O que fazer |
|---|---|---|
| métricas viram meta individual e ranking entre times | Lei de Goodhart: as pessoas otimizam o número, não o resultado | use as métricas para o time se comparar consigo mesmo ao longo do tempo |
| frequência de deploy subiu e a taxa de falha também | velocidade sem testes automáticos e sem rollback rápido | olhe as quatro métricas juntas, nunca uma só |
| lead time de semanas com deploys diários | o tempo está antes do pipeline: review, fila, aprovação | meça cada etapa (commit, PR aberto, merge, deploy) |
| "somos DevOps" porque há um time chamado DevOps | um novo silo entre dev e ops | responsabilidade compartilhada e plataforma self-service |
| change failure rate zero | ninguém registra as falhas, ou ninguém faz deploy | cheque a definição de falha e o volume de deploys |

## Teste seu entendimento

<details>
<summary>Por que o DORA mede velocidade e estabilidade juntas, em vez de só uma delas?</summary>
<p>Porque cada uma, sozinha, é fácil de manipular. Dá para ser estável não mudando nada, ou rápido ignorando a qualidade. Medidas juntas, mostram se o time consegue mudar com frequência sem quebrar, que é o que interessa ao negócio.</p>
</details>

<details>
<summary>Um provedor de nuvem teve uma queda de três horas. Isso entra no failed deployment recovery time?</summary>
<p>Não. A métrica mede a recuperação de falhas causadas por mudanças do próprio time. A queda do provedor importa para a disponibilidade e para o SLO, mas não diz nada sobre a segurança do processo de deploy.</p>
</details>

<details>
<summary>Qual prática costuma melhorar as quatro métricas ao mesmo tempo?</summary>
<p>Mudanças pequenas. Elas passam mais rápido pelo pipeline (lead time), permitem mais deploys (frequência), têm menos chance de quebrar (taxa de falha) e são mais fáceis de reverter ou corrigir (recuperação).</p>
</details>
