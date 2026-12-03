---
title: "Incidentes, Self-Healing e Postmortem Blameless"
description: "O ciclo de vida de um incidente em SRE: identificar, registrar, priorizar, responder com auto-cura e aprender com a análise de causa."
date: 2026-10-17
prerequisites: [cloud/sre-confiabilidade-e-toil, cloud/observabilidade-metricas-logs-traces]
related: [cloud/sli-slo-sla-error-budget, cloud/teste-do-caos-e-testes-de-resiliencia, kubernetes/probes-e-resource-limits]
updatedDate: 2026-12-01
fontes:
  - { titulo: "Google SRE Book: Postmortem Culture", url: "https://sre.google/sre-book/postmortem-culture/" }
  - { titulo: "Atlassian: Blameless postmortems", url: "https://www.atlassian.com/incident-management/postmortem/blameless" }
  - { titulo: "Etsy Code as Craft: Blameless PostMortems and a Just Culture", url: "https://www.etsy.com/codeascraft/blameless-postmortems" }
---

![Linha do tempo animada de um incidente: às 14:02 o alerta de 8% de respostas 5xx, às 14:03 a liveness falha e o kubelet reinicia o container, às 14:04 os erros caem, às 14:06 o incidente é registrado mesmo assim, às 16:40 os erros voltam por vazamento de memória e no D+2 acontece o postmortem blameless](./img/incidente-self-healing.gif)

## Em 30 segundos

- Um incidente passa por detectar, registrar, priorizar, responder e aprender. Pular o registro é o que faz o mesmo problema voltar.
- **Self-healing** reduz o tempo fora do ar, mas pode esconder a causa. Reinício automático não é correção.
- O **postmortem blameless** procura causas no sistema e no processo, não culpados. Sem medo de punição, as pessoas contam o que realmente aconteceu.

## O ciclo do incidente

Na pirâmide de confiabilidade do SRE, tudo começa no [[observabilidade-metricas-logs-traces|monitoramento]]. Em cima dele ficam o **gerenciamento de incidentes**, o **self-healing** e a **análise de causa**. Juntos formam o ciclo: detectar, tratar, aprender.

## Gerenciamento de incidentes

1. **Identificação:** perceber que há um incidente. Depende do monitoramento funcionando e precisa ser rápida, mas sem avisar qualquer erro pontual: se a falha se prolonga (alguns segundos já bastam), a equipe é notificada.
2. **Registro:** guardar o que está acontecendo, quando começou, a descrição e **quem descobriu** (plataforma de monitoramento, SRE, dev ou cliente). Respostas na família 5xx do HTTP, por exemplo, apontam problema na aplicação.
3. **Categorização:** por gravidade, urgência e área impactada.
4. **Priorização:** incidentes raramente vêm sozinhos. Se pagamentos (alta), saldo (média) e fatura (baixa) falham juntos, uma queda no banco de dados principal vale mais que "alta", porque provavelmente causa as outras.
5. **Resposta, resolução e encerramento:** não há fórmula única; uma técnica é o self-healing.

O registro existe para que, diante de um incidente parecido, outra equipe encontre como ele foi resolvido e reduza o tempo fora do ar. Os quatro primeiros passos parecem burocracia, mas sem eles cada incidente é resolvido do zero.

### Severidade e papéis

Combinar a escala de severidade antes do incidente evita discussão no meio dele. Um exemplo comum:

| Severidade | Critério | Resposta |
|---|---|---|
| SEV-1 | serviço principal fora ou perda de dados | todos acionados, comunicação a cada 30 min |
| SEV-2 | funcionalidade importante degradada, SLO em risco | plantão acionado imediatamente |
| SEV-3 | impacto pequeno ou com contorno | tratado no horário comercial |

Em incidentes maiores, separar os papéis acelera a resposta:

- **Incident Commander**: coordena, decide e delega. Não mexe no teclado.
- **Operações**: investiga e aplica a mitigação.
- **Comunicação**: atualiza a página de status, o suporte e a liderança.
- **Escriba**: anota horários e decisões no canal do incidente. É daí que sai a linha do tempo do postmortem.

A regra de ouro da resposta é **mitigar primeiro e investigar depois**: rollback, desligar a feature flag ou desviar o tráfego vêm antes de entender a causa raiz.

## Self-healing

Auto-cura: ao detectar o problema, a aplicação é derrubada e sobe de novo, de forma automatizada e em poucos segundos, de preferência em outra máquina e em ambiente novo.

```yaml
# Exemplo em Kubernetes: a liveness probe dispara o reinício do container
livenessProbe:
  httpGet:
    path: /healthz
    port: 8080
  periodSeconds: 10
  failureThreshold: 3
```

É um reinício automático que reduz o tempo fora do ar enquanto a causa real é investigada, e também uma forma de eliminar [[sre-confiabilidade-e-toil|toil]].

> Cuidado: o self-healing muitas vezes resolve só temporariamente. O incidente ainda precisa ser registrado e investigado, ou o mesmo problema volta e fica escondido pela auto-cura.

O GIF do topo mostra esse caso. Um vazamento de memória faz a aplicação degradar a cada duas horas; a liveness reinicia o container, os erros somem e o gráfico parece normal. Se ninguém registrar o primeiro alerta, o time só descobre o padrão semanas depois, quando o vazamento piora e os reinícios não dão mais conta. Um alerta sobre o próprio self-healing ajuda a não perder isso de vista:

```promql
# containers que reiniciaram mais de 3 vezes na última hora
increase(kube_pod_container_status_restarts_total[1h]) > 3
```

## Análise de causa e postmortem

Depois do incidente, a pergunta é: **o que aconteceu e por que o erro aconteceu?** Essa análise (o *postmortem*) é a última prática da base da pirâmide, e os registros do gerenciamento de incidentes são sua matéria-prima.

### Blameless

O formato recomendado é o **postmortem blameless** (sem culpa): o foco é entender causas, linha do tempo e ações preventivas, e não achar um culpado. Se as pessoas temem punição, escondem erros e reportam tarde, e o sistema aprende menos.

Um postmortem enxuto costuma ter:

- **Resumo e impacto:** o que quebrou, por quanto tempo e quem foi afetado.
- **Linha do tempo:** detecção, registro, resposta e resolução.
- **Causa(s) raiz e fatores contribuintes:** o "porquê" técnico e de processo.
- **O que funcionou e o que não funcionou** na resposta.
- **Ações corretivas** com responsável e prazo.

O objetivo é aprender com a falha para ela não se repetir, que é o princípio de aprendizado contínuo do SRE. O resultado também alimenta o planejamento de capacidade e os [[teste-do-caos-e-testes-de-resiliencia|testes de resiliência]].

### Os "5 porquês" sem culpar ninguém

Uma técnica simples para chegar à causa é perguntar "por quê?" até sair do sintoma e chegar no sistema:

1. Por que a API retornou 5xx? Os containers ficaram sem memória.
2. Por que ficaram sem memória? Um cache em memória crescia sem limite.
3. Por que crescia sem limite? A configuração de expiração foi removida num refactor.
4. Por que o refactor passou? Não há teste nem alerta de consumo de memória.
5. Por que não há? O serviço nunca teve um SLO nem métricas de saturação definidas.

Repare que nenhuma resposta é "porque fulano errou". A pessoa que fez o refactor agiu de forma razoável com o que o sistema permitia; o que falhou foram as barreiras.

## Na prática: um modelo de postmortem

Guarde o modelo num repositório e abra um arquivo por incidente. Versionado em Git, o postmortem pode ser revisado por pull request como qualquer outra mudança:

```markdown
# Postmortem: 5xx na API de pagamentos (2026-11-18)

**Severidade:** SEV-2 · **Duração:** 14:02 a 14:04 e 16:40 a 16:58 · **Autor:** time de pagamentos

## Resumo
Vazamento de memória no cache de sessões fez os containers reiniciarem em ciclos.
Cerca de 8% das requisições falharam nas janelas de impacto.

## Impacto
- 2.300 pagamentos com erro (reprocessados com sucesso depois)
- 18% do error budget do mês consumido

## Linha do tempo
| Horário | Evento |
|---|---|
| 14:02 | alerta de taxa de 5xx acima de 5% |
| 14:03 | liveness falha, kubelet reinicia os containers |
| 14:06 | incidente registrado como SEV-2 |
| 16:40 | erros voltam; padrão de 2 h identificado |
| 16:58 | rollback para a versão anterior |

## Causa raiz e fatores contribuintes
- expiração do cache removida no refactor da versão 3.8.0
- nenhum alerta de memória por container
- reinícios automáticos esconderam o primeiro sinal

## O que funcionou / o que não funcionou
- funcionou: alerta de 5xx disparou em 1 min; rollback levou 2 min
- não funcionou: ninguém olhou os restarts depois do primeiro alerta

## Ações
| Ação | Responsável | Prazo |
|---|---|---|
| restaurar a expiração do cache e criar teste | time de pagamentos | 2026-11-25 |
| alerta de restarts acima de 3/h | time de plataforma | 2026-11-22 |
| SLO de disponibilidade para a API | time de pagamentos | 2026-12-05 |
```

## Quando dá errado

| Sinal | Problema | O que fazer |
|---|---|---|
| ações do postmortem nunca fecham | postmortem tratado como formalidade | ações viram tickets com prazo e são revisadas na reunião do time |
| postmortem diz "erro humano" | a análise parou cedo demais | pergunte o que no sistema permitiu o erro |
| as pessoas evitam abrir incidentes | medo de exposição ou punição | liderança reforça o blameless; abrir incidente é bom comportamento |
| o mesmo incidente se repete | self-healing mascarando, sem registro | alerte sobre restarts e registre mesmo o que "se resolveu sozinho" |
| canal do incidente com 40 pessoas opinando | ninguém no papel de Incident Commander | um IC por incidente, que decide e delega |

## Teste seu entendimento

<details>
<summary>O serviço caiu e voltou sozinho em 30 segundos por causa da liveness probe. Precisa registrar o incidente?</summary>
<p>Sim. O self-healing resolveu o sintoma, não a causa. Sem registro, ninguém percebe que o mesmo problema acontece todo dia, até ele crescer além do que o reinício consegue cobrir.</p>
</details>

<details>
<summary>Às 14:10 a causa ainda não é conhecida, mas o problema começou junto com o deploy das 13:58. O que fazer?</summary>
<p>Rollback. Mitigar vem antes de investigar: volte à versão anterior e procure a causa com o serviço estável.</p>
</details>

<details>
<summary>O que está errado na ação "conversar com o dev para ter mais atenção"?</summary>
<p>Ela depende de uma pessoa não errar de novo, e pessoas erram. Uma boa ação muda o sistema: um teste, um alerta, uma validação no pipeline ou uma proteção que impeça o mesmo erro.</p>
</details>
