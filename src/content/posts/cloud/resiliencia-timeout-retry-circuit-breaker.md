---
title: "Resiliência: Timeout, Retry, Circuit Breaker e Bulkhead"
description: "Padrões de timeout, retry, circuit breaker e bulkhead para que a falha de um serviço não derrube o sistema inteiro."
date: 2026-09-27
updatedDate: 2026-12-02
related: [cloud/teste-do-caos-e-testes-de-resiliencia, kubernetes/probes-e-resource-limits, cloud/observabilidade-metricas-logs-traces]
fontes:
  - { titulo: "Martin Fowler: CircuitBreaker", url: "https://martinfowler.com/bliki/CircuitBreaker.html" }
  - { titulo: "Amazon Builders' Library: Timeouts, retries, and backoff with jitter", url: "https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/" }
  - { titulo: "Microsoft Learn: Padrão Bulkhead", url: "https://learn.microsoft.com/pt-br/azure/architecture/patterns/bulkhead" }
---

![Máquina de estados animada de um circuit breaker: de CLOSED vai para OPEN depois de 5 timeouts; após 30 segundos passa a HALF-OPEN e deixa uma chamada de teste passar; o teste falha e o circuito volta a OPEN; na segunda tentativa o teste dá certo e ele volta a CLOSED](./img/circuit-breaker-estados.gif)

## Em 30 segundos

- **Timeout** limita quanto tempo você espera; **retry** tenta de novo o que falhou por acaso; **circuit breaker** para de chamar quem está claramente doente; **bulkhead** impede que uma dependência consuma todos os recursos.
- Uma dependência **lenta** é mais perigosa que uma fora do ar: cada chamada presa segura uma thread, e o serviço que chama cai junto.
- Retry sem limite e sem backoff transforma um problema pequeno numa sobrecarga, e retries em várias camadas se multiplicam.

## O problema

Sistemas distribuídos enfrentam latência, perda de rede, sobrecarga e indisponibilidade parcial o tempo todo. Como as falhas vão acontecer de qualquer jeito, o desafio é impedir que a falha de um componente se espalhe.

O caminho típico da cascata: o serviço de pagamento fica lento. O serviço de pedidos, que chama o pagamento sem timeout, acumula threads esperando. O pool de threads esgota, e agora o pedido também não responde, nem para as rotas que não usam pagamento. O gateway, por sua vez, começa a esperar pelo pedido.

## Timeout

Defina um tempo máximo de espera para **toda** chamada de rede: HTTP, banco, fila, cache. O padrão de muitas bibliotecas é esperar para sempre, ou por minutos.

O valor certo vem da latência real da dependência: um pouco acima do p99 observado. E os timeouts precisam diminuir à medida que se desce na cadeia. Se o gateway espera 3 s, o serviço que ele chama não pode esperar 5 s pela dependência dele, ou vai continuar trabalhando numa resposta que ninguém mais quer.

## Retry com backoff e jitter

Retry é útil para falhas **transitórias**: uma conexão resetada, um timeout pontual, um 503 durante um deploy. Para falhas permanentes (400, 404, erro de validação), tentar de novo só gasta recurso.

- **Backoff exponencial**: aumentar o intervalo entre tentativas (1 s, 2 s, 4 s, 8 s) para dar tempo à dependência.
- **Jitter**: somar uma variação aleatória ao intervalo, para que mil clientes que falharam juntos não voltem todos no mesmo segundo.
- **Idempotência**: só repita automaticamente operações que podem ser repetidas sem efeito colateral. Repetir um `POST /pagamentos` sem uma chave de idempotência pode cobrar o cliente duas vezes.

Retries em camadas se multiplicam:

```
Cliente tenta 3x → Gateway tenta 3x → Serviço tenta 3x = até 27 chamadas ao banco
```

Defina um orçamento de retry por requisição, não por camada, e prefira que só uma camada retente.

## Circuit Breaker

Funciona como um disjuntor: quando as falhas passam de um limite, o circuito **abre** e as chamadas falham imediatamente, sem nem tentar. A dependência ganha tempo para se recuperar, e quem chama deixa de gastar threads esperando.

| Estado | O que acontece | Muda quando |
|---|---|---|
| **CLOSED** | chamadas passam; o breaker conta as falhas | falhas passam do limite (ex.: 50% em 20 chamadas, ou 5 seguidas) |
| **OPEN** | chamadas falham na hora, sem tocar a dependência | o tempo de espera acaba (ex.: 30 s) |
| **HALF-OPEN** | algumas chamadas de teste passam | se derem certo, volta a CLOSED; se falharem, volta a OPEN |

Enquanto o circuito está aberto, entra o **fallback**: uma resposta em cache, um valor padrão, uma funcionalidade reduzida ("pagamento em processamento, você receberá um e-mail"). O fallback precisa ser seguro e nunca esconder um problema crítico: estoque fictício ou pagamento falsamente aprovado são piores que um erro.

## Bulkhead

O nome vem das anteparas de um navio: um compartimento alagado não afunda os outros. Em software, cada dependência ganha o próprio pool de threads, de conexões ou de fila. Se o pagamento travar, ele esgota só o pool dele, e as rotas de catálogo e de conta continuam respondendo.

No Kubernetes, os [[probes-e-resource-limits|limits de CPU e memória]] fazem o papel de bulkhead entre Pods, e um Pod por função (API pública separada do processamento em lote) faz o mesmo entre cargas.

## Na prática: timeout e retry com curl

Um servidor local que demora 5 s para responder:

```python
# lento.py
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

class H(BaseHTTPRequestHandler):
    def do_GET(self):
        print("chegou", flush=True)
        time.sleep(5)
        self.send_response(200); self.end_headers(); self.wfile.write(b"ok\n")

ThreadingHTTPServer(("127.0.0.1", 8099), H).serve_forever()
```

Sem timeout, o cliente espera o tempo que o servidor quiser. Com timeout, desiste em 1 s:

```console
$ time curl -s http://127.0.0.1:8099/
ok
real    0m5.01s

$ time curl -sS --max-time 1 http://127.0.0.1:8099/
curl: (28) Operation timed out after 1001 milliseconds with 0 bytes received
real    0m1.01s
```

Agora com 3 retries. O curl aplica backoff exponencial sozinho:

```console
$ time curl --max-time 1 --retry 3 --retry-all-errors -o /dev/null http://127.0.0.1:8099/
Warning: Problem : timeout. Will retry in 1 seconds. 3 retries left.
Warning: Problem : timeout. Will retry in 2 seconds. 2 retries left.
Warning: Problem : timeout. Will retry in 4 seconds. 1 retries left.
curl: (28) Operation timed out after 1001 milliseconds with 0 bytes received
real    0m11.02s
```

Quatro tentativas de 1 s mais 1 + 2 + 4 s de espera: 11 s para descobrir que o servidor não ia responder. E o log do servidor mostra o outro lado: ele recebeu **4 requisições** e continuou processando cada uma por 5 s, mesmo depois que o cliente desistiu. O timeout protege quem chama, mas não alivia a dependência. Quem alivia é o circuit breaker, que para de mandar chamadas.

## Onde configurar: biblioteca ou service mesh

Os padrões podem morar no código (Resilience4j em Java, Polly em .NET, `tenacity` em Python) ou na rede, num service mesh. Com Istio, timeout e retry ficam no VirtualService e o equivalente ao circuit breaker no DestinationRule:

```yaml
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: pagamento
spec:
  hosts: [pagamento]
  http:
    - route:
        - destination:
            host: pagamento
      timeout: 2s
      retries:
        attempts: 2
        perTryTimeout: 500ms
        retryOn: connect-failure,reset,503
---
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata:
  name: pagamento
spec:
  host: pagamento
  trafficPolicy:
    connectionPool:
      tcp:
        maxConnections: 100          # bulkhead
      http:
        http1MaxPendingRequests: 50
    outlierDetection:                # tira do balanceamento quem falha
      consecutive5xxErrors: 5
      interval: 10s
      baseEjectionTime: 30s
```

O `outlierDetection` atua por instância: remove do balanceamento o Pod que acumulou erros, por um tempo, e depois o testa de novo. A vantagem do mesh é a configuração uniforme sem mexer no código; a da biblioteca é poder escolher o fallback, que só a aplicação sabe qual é.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| uma dependência lenta derruba serviços que nem a usam | sem timeout e sem bulkhead: threads esgotadas | métricas do pool de threads e conexões |
| a dependência se recupera e cai de novo logo em seguida | retries de todos os clientes ao mesmo tempo | backoff sem jitter; veja picos sincronizados |
| cliente cobrado duas vezes | retry de operação não idempotente | chave de idempotência no `POST` |
| breaker nunca abre | limite alto demais ou timeouts não contados como falha | métricas de estado do breaker |
| breaker abre por qualquer erro 404 | erros de cliente contados como falha da dependência | conte só 5xx e timeouts |
| latência total maior que o timeout do gateway | timeouts internos maiores que os externos | some os timeouts ao longo da cadeia |

## Teste seu entendimento

<details>
<summary>Por que uma dependência lenta pode ser pior que uma fora do ar?</summary>
<p>Uma dependência fora do ar recusa a conexão na hora, e o erro é rápido. Uma lenta segura cada chamada até o timeout (ou para sempre, sem timeout), esgotando threads e conexões de quem chama, que passa a falhar também.</p>
</details>

<details>
<summary>O cliente tem timeout de 1 s. Isso reduz a carga no servidor lento?</summary>
<p>Não. O servidor continua processando a requisição abandonada, e um retry ainda adiciona outra. Quem reduz a carga é o circuit breaker, que para de enviar chamadas enquanto a dependência não se recupera.</p>
</details>

<details>
<summary>Para que serve o estado HALF-OPEN?</summary>
<p>Para testar a recuperação com risco controlado. Em vez de liberar todo o tráfego de uma vez quando o tempo de espera acaba, o breaker deixa passar poucas chamadas. Se derem certo, fecha; se falharem, volta a abrir.</p>
</details>
