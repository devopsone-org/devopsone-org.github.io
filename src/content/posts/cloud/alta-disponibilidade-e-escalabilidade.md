---
title: "Alta disponibilidade e escalabilidade em nuvem"
description: "Diferença entre escalar vertical e horizontalmente, e como eliminar pontos únicos de falha."
date: 2026-09-27
updatedDate: 2026-12-02
related: [kubernetes/horizontal-pod-autoscaler, redes/proxy-reverse-proxy-e-load-balancer, cloud/fundamentos-aws-nuvem-custos-e-seguranca, cloud/sli-slo-sla-error-budget]
fontes:
  - { titulo: "AWS Well-Architected: Pilar de confiabilidade", url: "https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html" }
  - { titulo: "Red Hat: O que é alta disponibilidade?", url: "https://www.redhat.com/pt-br/topics/linux/what-is-high-availability" }
  - { titulo: "AWS: Infraestrutura global", url: "https://aws.amazon.com/pt/about-aws/global-infrastructure/" }
---

![Métrica animada: com load balancer de 99,99%, app de 99,5% por instância e banco de 99,95%, o sistema fica 315 minutos por ano fora do ar mesmo com 3 instâncias da app; a disponibilidade vai de 99,440% com 1 instância para 99,938% com 2 e 99,940% com 3, e só chega a 99,990% com o banco em Multi-AZ](./img/ha-disponibilidade-composta.gif)

## Em 30 segundos

- **Escalar** é aguentar mais carga; **alta disponibilidade** é continuar no ar quando algo quebra. Escalar horizontalmente ajuda nas duas, mas só se não sobrar nenhum componente único no caminho.
- Componentes em **série** multiplicam suas disponibilidades: o sistema é sempre menos disponível que a sua peça mais fraca.
- Componentes em **paralelo** precisam de alguém que tire o que falhou de rotação, e esse alguém (o health check) tem tempos que definem quanto o usuário sente a falha.

## Escalabilidade vertical vs horizontal

| | Vertical (scale up) | Horizontal (scale out) |
|---|---|---|
| Como | instância maior: mais CPU e memória | mais instâncias atrás de um balanceador |
| Limite | o maior tipo de máquina disponível | praticamente nenhum |
| Downtime para escalar | em geral sim (reiniciar a instância) | não |
| Exige da aplicação | nada | ser **stateless**: sessão e arquivos fora da instância |
| Tolerância a falha | nenhuma: continua uma máquina só | perde uma, as outras seguram |

```
                 ┌──────────────┐
   requisições → │ Load Balancer│
                 └──────┬───────┘
             ┌──────────┼──────────┐
             ▼          ▼          ▼
        instância1  instância2  instância3   (em AZs diferentes)
```

## A conta da disponibilidade

Se uma requisição passa por load balancer, aplicação e banco, os três precisam estar de pé ao mesmo tempo. A disponibilidade do caminho é o produto:

```
série:     A = A_lb × A_app × A_db
paralelo:  A = 1 − (1 − A_instância)^n     (n cópias, falhas independentes)
```

Com LB de 99,99%, cada instância da app com 99,5% e banco de 99,95%:

```python
# disponibilidade.py
def paralelo(a, n): return 1 - (1 - a) ** n
lb, app, db = 0.9999, 0.995, 0.9995
cenarios = {
    "app 1 instância":     lb * app * db,
    "app 2 instâncias":    lb * paralelo(app, 2) * db,
    "app 3 instâncias":    lb * paralelo(app, 3) * db,
    "app 3 + db Multi-AZ": lb * paralelo(app, 3) * paralelo(db, 2),
}
for nome, a in cenarios.items():
    print(f"{nome:22s} {a*100:.3f}%  {(1-a)*365*24*60:7.0f} min/ano fora")
```

```console
$ python3 disponibilidade.py
app 1 instância        99.440%     2942 min/ano fora
app 2 instâncias       99.938%      328 min/ano fora
app 3 instâncias       99.940%      315 min/ano fora
app 3 + db Multi-AZ    99.990%       53 min/ano fora
```

A segunda instância da app corta o tempo fora de 49 horas para 5,5 horas por ano. A terceira quase não muda nada, porque o banco único passou a ser o gargalo. Só a réplica do banco leva o sistema a 99,99%. A fórmula de paralelo assume falhas **independentes**: três instâncias na mesma zona de disponibilidade caem juntas com a zona, e a conta real fica bem pior.

## Eliminando pontos únicos de falha (SPOF)

- **Várias zonas de disponibilidade**: instâncias espalhadas em 2 ou 3 AZs da mesma região, para sobreviver à queda de um datacenter inteiro.
- **Banco replicado com failover**: Multi-AZ no RDS, réplicas síncronas no Cloud SQL. A réplica de leitura sozinha não é failover; alguém precisa promovê-la.
- **Health checks no load balancer**: instâncias que falham são retiradas da rotação sem intervenção manual.
- **Os SPOFs escondidos**: o NAT Gateway numa AZ só, o DNS com um único provedor, o certificado que expira, a pessoa que é a única que sabe fazer o deploy.

## Na prática: o custo de um health check passivo

Um nginx balanceando dois backends num laboratório com Docker, com checagem passiva (o nginx só percebe a falha quando uma requisição de verdade falha):

```nginx
upstream app {
  server app1:80 max_fails=1 fail_timeout=10s;
  server app2:80 max_fails=1 fail_timeout=10s;
}
server {
  location / {
    proxy_pass http://app;
    proxy_next_upstream error timeout http_502;
  }
}
```

Com os dois de pé, as respostas alternam. Parando o `app2` e medindo o tempo de cada requisição:

```console
$ docker stop app2
$ for i in 1 2 3 4; do curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' localhost:8088; done
200 60.053769s
200 0.001576s
200 0.002153s
200 0.002092s
```

Nenhum erro chegou ao cliente: o nginx tentou o `app2`, desistiu e repetiu no `app1`. Mas o primeiro usuário esperou **60 segundos**, o `proxy_connect_timeout` padrão, porque o IP do container parado simplesmente não responde. No log:

```console
[error] upstream timed out (110: Operation timed out) while connecting to upstream ... upstream: "http://172.27.0.3:80/"
```

Com `proxy_connect_timeout 2s;` no `location`, a mesma queda custou 2 segundos a uma requisição:

```console
200 0.001966s
200 2.005085s
200 0.002254s
200 0.001949s
```

Load balancers gerenciados (ALB, Cloud Load Balancing) fazem checagem **ativa**: batem num endpoint de saúde a cada poucos segundos e tiram a instância antes de um usuário real cair nela. Mesmo assim, intervalo × número de falhas é o tempo em que o tráfego ainda vai para a instância morta.

## Auto Scaling

```yaml
# exemplo conceitual de política de auto scaling
min_size: 2
max_size: 10
target_tracking:
  metric: cpu_utilization
  target_value: 60
```

O Auto Scaling Group mantém um mínimo de instâncias saudáveis mesmo sem carga e adiciona instâncias quando a métrica passa do alvo. É o mesmo princípio do [[horizontal-pod-autoscaler|HPA]] do Kubernetes, aplicado a VMs. `min_size: 2` já é uma decisão de disponibilidade: com 1, qualquer falha derruba o serviço até a substituta subir.

> Defina RTO (quanto tempo pode ficar fora) e RPO (quantos dados pode perder) **antes** de desenhar a arquitetura. São eles que dizem se uma réplica assíncrona basta ou se é preciso replicação síncrona, com o custo de latência que isso traz.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| requisições lentas por segundos logo após uma falha | timeout de conexão alto com checagem passiva | log do proxy com `upstream timed out`; tempos no access log |
| usuário perde a sessão ao ser balanceado | estado em memória local da instância | sessão em Redis ou banco; teste com 2 instâncias |
| zona caiu e o serviço caiu junto | todas as instâncias (ou o NAT, ou o banco) na mesma AZ | distribuição por AZ no console do provedor |
| auto scaling sobe instâncias que caem em seguida | health check aprovando antes de a app estar pronta | grace period e endpoint de saúde que testa dependências |
| 3 réplicas e mesmo assim indisponível | um componente único no caminho | desenhe o caminho da requisição e marque cada SPOF |

## Teste seu entendimento

<details>
<summary>Por que a terceira instância da aplicação quase não aumentou a disponibilidade no exemplo?</summary>
<p>Porque o banco único, com 99,95%, virou o limite. Em série, o sistema nunca fica mais disponível que o componente mais fraco do caminho. O ganho seguinte só vem da redundância no banco.</p>
</details>

<details>
<summary>No laboratório, nenhum erro chegou ao cliente. Então a falha foi transparente?</summary>
<p>Não. O nginx repetiu a requisição no outro backend, mas só depois de esperar o timeout de conexão. Com o padrão de 60 s, um usuário ficou um minuto esperando. Timeout baixo ou checagem ativa reduzem esse impacto.</p>
</details>

<details>
<summary>Quando escalar verticalmente é a escolha certa?</summary>
<p>Quando a aplicação não é stateless e não pode ser dividida facilmente, como um banco relacional primário. Escala-se para cima para ganhar capacidade, e a disponibilidade vem de uma réplica com failover, não de várias instâncias ativas.</p>
</details>
