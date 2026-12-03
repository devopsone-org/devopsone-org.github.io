---
title: "Observabilidade: métricas, logs e traces"
description: "A diferença entre monitoramento e observabilidade e como métricas, logs e traces se complementam."
date: 2026-09-27
updatedDate: 2026-12-02
related: [cloud/sli-slo-sla-error-budget, cloud/incidentes-self-healing-e-postmortem-blameless, redes/snmp-gerenciamento-de-redes]
fontes:
  - { titulo: "OpenTelemetry: Observability primer", url: "https://opentelemetry.io/docs/concepts/observability-primer/" }
  - { titulo: "Prometheus: Metric and label naming", url: "https://prometheus.io/docs/practices/naming/" }
  - { titulo: "OpenTelemetry: Collector", url: "https://opentelemetry.io/docs/collector/" }
---

![Diagrama animado de um pipeline de observabilidade: a aplicação, instrumentada com o SDK do OpenTelemetry, envia tudo ao OTel Collector, que distribui métricas para o Prometheus, logs para o Loki e traces para o Tempo; o Grafana consulta os três](./img/otel-pipeline.gif)

## Em 30 segundos

- **Métricas** dizem que algo está errado, **traces** mostram onde, **logs** explicam por quê.
- O que torna os três sinais úteis juntos é a **correlação**: o mesmo `trace_id` no trace e no log, e os mesmos labels de serviço em todos.
- O **OpenTelemetry** padronizou a instrumentação. A aplicação envia tudo num formato só (OTLP), e o backend pode ser trocado sem mexer no código.

## Monitoramento x Observabilidade

Monitoramento responde perguntas que você já sabia que precisava fazer ("a CPU passou de 90%?"). **Observabilidade** permite investigar situações inesperadas ("por que só os pagamentos com cupom ficaram lentos?") sem ter instrumentado aquele cenário exato de antemão. Monitoramento é parte da observabilidade, e não o contrário.

Na prática, a diferença aparece na quantidade de contexto que cada evento carrega. Um contador de erros diz quantos. Um trace com atributos (rota, versão, região, tipo de cliente) deixa você recortar os erros por qualquer uma dessas dimensões depois que o problema aparece.

## Os três sinais

| Sinal | Responde | Custo | Exemplo de ferramenta |
|---|---|---|---|
| **Métricas** | quanto, com que frequência, qual tendência | baixo: números agregados | Prometheus, Mimir |
| **Logs** | o que aconteceu, com detalhe | alto em volume | Loki, Elasticsearch |
| **Traces** | por onde a requisição passou e onde gastou tempo | médio, controlado por amostragem | Tempo, Jaeger |

```json
{
  "timestamp": "2026-12-02T14:00:00.850Z",
  "level": "ERROR",
  "service": "pedido",
  "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
  "message": "Timeout ao acessar banco"
}
```

Um log **estruturado** (JSON, com campos fixos) pode ser filtrado e agregado. Um log em texto livre só pode ser lido. E o campo `trace_id` é o que liga esse log ao trace da requisição que o gerou.

## Traces em detalhe

Um **trace** representa a jornada completa de uma requisição; cada operação dentro dela é um **span**, com início, duração, status e atributos. Os spans se organizam em árvore pelo `parent_id`.

```
POST /pedidos             ████████████████████████  850 ms  ERRO
├─ auth.verificar         ██                         40 ms
├─ estoque.reservar           ████                  120 ms
└─ db.insert pedido                ████████████████ 680 ms  timeout
```

Para o trace atravessar serviços, o contexto viaja nos headers da requisição. O padrão é o **W3C Trace Context**:

```
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             │  └──────────── trace_id ────────┘ └─ span pai ───┘ └ amostrado
             versão
```

Se um serviço no meio do caminho não repassa esse header (um proxy antigo, um cliente HTTP sem instrumentação), o trace se parte em dois e a investigação perde o fio.

## OpenTelemetry e o Collector

O **OpenTelemetry** (OTel) é o padrão da CNCF para gerar e transportar telemetria. Tem SDKs para as principais linguagens, instrumentação automática para frameworks comuns e um protocolo, o **OTLP**.

O **Collector** fica entre as aplicações e os backends. Ele recebe OTLP, processa (agrupa em lotes, filtra, remove dados sensíveis, aplica amostragem) e exporta para um ou vários destinos. Trocar o Jaeger pelo Tempo, ou mandar os mesmos dados para dois lugares durante uma migração, vira mudança de configuração do Collector, sem deploy das aplicações.

## Na prática: um span chegando ao Collector

Suba o Collector com um receptor OTLP/HTTP e o exportador `debug`, que imprime no log tudo que recebe:

```yaml
# config.yaml
receivers:
  otlp:
    protocols:
      http:
        endpoint: 0.0.0.0:4318
processors:
  batch: {}
exporters:
  debug:
    verbosity: detailed
service:
  pipelines:
    traces:
      receivers: [otlp]
      processors: [batch]
      exporters: [debug]
```

```bash
docker run -d --rm --name otelcol -p 127.0.0.1:4318:4318 \
  -v "$PWD/config.yaml:/etc/otelcol/config.yaml:ro" \
  otel/opentelemetry-collector:0.115.0
```

Agora envie um span na mão, do jeito que um SDK faria. É uma requisição `POST /pedidos` que terminou em 504:

```json
{"resourceSpans":[{"resource":{"attributes":[{"key":"service.name","value":{"stringValue":"pedido"}}]},
"scopeSpans":[{"spans":[{"traceId":"4bf92f3577b34da6a3ce929d0e0e4736","spanId":"00f067aa0ba902b7",
"name":"POST /pedidos","kind":2,"startTimeUnixNano":"1796220000000000000","endTimeUnixNano":"1796220000850000000",
"attributes":[{"key":"http.response.status_code","value":{"intValue":"504"}}],
"status":{"code":2,"message":"timeout no banco"}}]}]}]}
```

```console
$ curl -s -X POST http://127.0.0.1:4318/v1/traces \
    -H 'Content-Type: application/json' -d @span.json
{"partialSuccess":{}}

$ docker logs otelcol 2>&1 | grep -A 14 'Span #0'
Span #0
    Trace ID       : 4bf92f3577b34da6a3ce929d0e0e4736
    Parent ID      :
    ID             : 00f067aa0ba902b7
    Name           : POST /pedidos
    Kind           : Server
    Start time     : 2026-12-02 14:00:00 +0000 UTC
    End time       : 2026-12-02 14:00:00.85 +0000 UTC
    Status code    : Error
    Status message : timeout no banco
Attributes:
     -> http.response.status_code: Int(504)
```

`Parent ID` vazio indica o span raiz do trace. Num sistema real, os spans do estoque e do banco chegariam com esse ID como pai. Trocando o exportador `debug` por `otlp` apontando para o Tempo, o mesmo span aparece no Grafana. Para limpar: `docker rm -f otelcol`.

## Cardinalidade e custo

Cada combinação diferente de labels numa métrica é uma **série temporal** separada. Uma métrica com `rota` (50 valores) e `status` (10 valores) gera até 500 séries. Acrescente `user_id` com um milhão de usuários e são 500 milhões: o Prometheus fica sem memória e a conta do serviço gerenciado explode.

A regra prática: label de métrica tem poucos valores possíveis. Identificadores únicos (usuário, pedido, request) vão nos **atributos do trace** ou nos **campos do log**, onde alta cardinalidade é esperada.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| Prometheus com memória subindo sem parar | label com alta cardinalidade (`user_id`, URL com ID) | `topk(10, count by (__name__)({__name__=~".+"}))` |
| trace aparece cortado entre dois serviços | header `traceparent` não propagado | inspecione os headers que chegam ao segundo serviço |
| log de erro sem como achar o trace | log sem `trace_id` | ative a injeção de contexto do SDK no logger |
| alerta dispara e ninguém sabe o que fazer | alerta em causa (CPU) em vez de sintoma (erro, latência) | alerte sobre o SLO e o consumo do error budget |
| o erro raro não está em nenhum trace | amostragem fixa de 1% descartou justamente ele | *tail sampling* no Collector: guarde todos os erros |
| senha aparecendo nos logs | corpo da requisição logado sem filtro | processador de atributos no Collector para mascarar |

## Teste seu entendimento

<details>
<summary>A latência p99 subiu. Qual sinal você abre primeiro, e qual depois?</summary>
<p>A métrica mostrou o problema. Depois, os traces das requisições lentas mostram em qual serviço e em qual operação o tempo foi gasto. Por fim, os logs daquele serviço, filtrados pelo <code>trace_id</code>, explicam a causa.</p>
</details>

<details>
<summary>Por que <code>user_id</code> pode ser atributo de um span mas não label de uma métrica?</summary>
<p>Cada valor de label cria uma série temporal permanente no banco de métricas, e milhões de usuários viram milhões de séries. No trace, o atributo é só um campo daquele evento, sem custo multiplicado.</p>
</details>

<details>
<summary>Qual a vantagem de as aplicações mandarem tudo para um Collector, em vez de direto para o backend?</summary>
<p>O Collector desacopla a aplicação do backend. Trocar de ferramenta, enviar para dois destinos, aplicar amostragem ou mascarar dados sensíveis passa a ser mudança de configuração num lugar só, sem alterar e reimplantar cada serviço.</p>
</details>
