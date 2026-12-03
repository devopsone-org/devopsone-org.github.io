---
title: "Estratégias de deploy: Rolling, Blue-Green e Canary"
description: "Como reduzir o risco de cada implantação escolhendo a estratégia certa para o cenário."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [ci-cd/integracao-entrega-e-implantacao-continuas]
related: [kubernetes/deployments-e-replicasets, kubernetes/argo-concept-e-importance, cloud/sli-slo-sla-error-budget]
fontes:
  - { titulo: "Martin Fowler: BlueGreenDeployment", url: "https://martinfowler.com/bliki/BlueGreenDeployment.html" }
  - { titulo: "Danilo Sato: CanaryRelease", url: "https://martinfowler.com/bliki/CanaryRelease.html" }
  - { titulo: "Pete Hodgson: Feature Toggles", url: "https://martinfowler.com/articles/feature-toggles.html" }
---

![Comparação animada entre rolling, blue-green e canary: o rolling vence em infraestrutura extra e complexidade, o canary limita o raio de impacto a uma fatia, blue-green e canary fazem rollback em segundos, e só o blue-green evita duas versões atendendo juntas](./img/deploy-3-estrategias.gif)

## Em 30 segundos

- **Rolling** troca as instâncias aos poucos. **Blue-Green** troca todo o tráfego de uma vez entre dois ambientes. **Canary** expõe a versão nova a uma fatia pequena do tráfego e aumenta conforme as métricas confirmam.
- O que diferencia as três é o **raio de impacto** de um bug e a **velocidade do rollback**.
- Nas três, as duas versões convivem em algum momento. Banco de dados e APIs precisam aguentar isso.

## Rolling Update

Substitui as instâncias antigas pelas novas gradualmente, sem duplicar o ambiente.

```
V1 V1 V1 V1 → V2 V1 V1 V1 → V2 V2 V1 V1 → V2 V2 V2 V2
```

É o padrão do [[deployments-e-replicasets|Deployment]] no Kubernetes: simples e sem infraestrutura extra. Durante o rollout, as duas versões atendem usuários ao mesmo tempo, e o rollback é outro rolling update, no sentido contrário.

## Blue-Green

Mantém dois ambientes completos: **Blue** (versão atual, recebendo tráfego) e **Green** (versão nova, já implantada e testada, sem tráfego). Depois de validar o Green, o balanceador troca todo o tráfego de uma vez.

- Rollback quase instantâneo: basta apontar o tráfego de volta para o Blue.
- Dá para testar a versão nova em produção, com a infraestrutura real, antes de qualquer usuário chegar nela.
- Custo: dois ambientes completos, ao menos durante a transição. E a troca é tudo ou nada: se a versão nova tiver um bug que só aparece com tráfego real, todos os usuários são afetados até o rollback.

No Kubernetes, o jeito mais simples é ter dois Deployments (`app-blue` e `app-green`) e trocar o `selector` do Service de `versao: blue` para `versao: green`.

## Canary

A versão nova recebe uma fração pequena do tráfego real, que aumenta progressivamente conforme a confiança cresce:

```
V1 = 95%, V2 = 5%  →  V1 = 75%, V2 = 25%  →  V1 = 50%, V2 = 50%  →  V2 = 100%
```

![Diagrama animado de um canary: os usuários chegam ao Ingress, que divide o tráfego por peso; 90% das requisições vão para a v1 estável e 10% para a v2 canary](./img/canary-deploy.gif)

Reduz o **raio de impacto** de um bug: se algo der errado, só uma fração dos usuários é afetada. Mas canary sem observabilidade é rollout às cegas: você está expondo usuários reais sem conseguir medir o impacto. A decisão de avançar ou voltar deve vir de métricas comparando as duas versões: taxa de erro, latência p99 e, se possível, métricas de negócio como conversão.

Ferramentas como **Argo Rollouts** e **Flagger** automatizam isso: aumentam o peso em etapas, consultam o Prometheus entre uma etapa e outra e fazem o rollback sozinhas se as métricas piorarem.

## Comparando

| | Rolling | Blue-Green | Canary |
|---|---|---|---|
| Infraestrutura extra | quase nenhuma | o dobro, durante a troca | pouca |
| Raio de impacto de um bug | cresce durante o rollout | todos, depois da troca | só a fatia do canary |
| Velocidade do rollback | minutos | segundos | segundos |
| Precisa de observabilidade | ajuda | ajuda | é obrigatória |
| Complexidade | baixa | média | alta |

## Feature flags: deploy não é release

Deploy (colocar código novo em produção) e release (liberar uma funcionalidade para os usuários) são coisas diferentes. **Feature flags** separam os dois: o código vai para produção desligado e é ativado depois, sem novo deploy, para um grupo de usuários, um percentual ou todo mundo. Na prática, é um canary no nível da funcionalidade, com rollback em um clique.

## Na prática: canary por proporção de réplicas

O jeito mais simples de fazer canary no Kubernetes, sem nenhuma ferramenta extra: dois Deployments com o mesmo label que o Service seleciona. O tráfego se divide pela proporção de Pods.

```yaml
# canary.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: app-v1
spec:
  replicas: 9
  selector:
    matchLabels: {app: app, versao: v1}
  template:
    metadata:
      labels: {app: app, versao: v1}
    spec:
      containers:
        - name: app
          image: hashicorp/http-echo:1.0
          args: ["-text=v1", "-listen=:8080"]
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: app-v2
spec:
  replicas: 1
  selector:
    matchLabels: {app: app, versao: v2}
  template:
    metadata:
      labels: {app: app, versao: v2}
    spec:
      containers:
        - name: app
          image: hashicorp/http-echo:1.0
          args: ["-text=v2", "-listen=:8080"]
---
apiVersion: v1
kind: Service
metadata:
  name: app
spec:
  selector:
    app: app          # pega as duas versões
  ports:
    - port: 80
      targetPort: 8080
```

Num cluster [kind](https://kind.sigs.k8s.io/), aplique e mande 500 requisições:

```console
$ kubectl apply -f canary.yaml
$ kubectl run tmp --rm -i --image=busybox:1.36 --restart=Never -- \
    sh -c 'for i in $(seq 1 500); do wget -qO- http://app; done | sort | uniq -c'
    445 v1
     55 v2
```

Cerca de 11% para a v2, perto dos 10% esperados com 1 de 10 Pods. Para avançar, escale a v2 para cima e a v1 para baixo; para desistir, `kubectl scale deploy/app-v2 --replicas=0`.

A limitação fica clara: para mandar 1% do tráfego, seriam necessários 99 Pods da v1. Por isso, em produção, o canary costuma usar divisão por peso no Ingress, no Gateway API ou num service mesh, independente da quantidade de réplicas.

## Quando dá errado

| Sinal | Problema | O que fazer |
|---|---|---|
| erro de coluna inexistente durante o deploy | a v1 não entende o schema que a v2 mudou | *expand and contract* nas migrações |
| canary "passou" e a v2 quebrou com 100% | métrica errada ou fatia pequena demais para ter sinal | compare erro e latência por versão, com volume suficiente |
| usuário alterna entre v1 e v2 a cada clique | sem afinidade de sessão no canary | roteie por usuário (cookie, header) |
| blue-green trocou e as conexões caíram | balanceador sem drenagem de conexões | configure o tempo de drenagem |
| rollback do blue-green não resolveu | o Green já tinha gravado dados num formato novo | migrações compatíveis com as duas versões |

> Nenhuma estratégia de deploy resolve migração de dados sozinha. Mudança de schema com rolling, blue-green ou canary pede o padrão **expand and contract**: primeiro adiciona a estrutura nova compatível com o código antigo, depois migra os consumidores e só no fim remove a estrutura antiga.

## Teste seu entendimento

<details>
<summary>Qual estratégia oferece o rollback mais rápido e qual limita melhor o número de usuários afetados por um bug?</summary>
<p>Blue-green e canary têm rollback em segundos, porque é só redirecionar o tráfego. O canary limita melhor o impacto, porque só a fatia da versão nova vê o bug.</p>
</details>

<details>
<summary>Por que um canary sem métricas por versão é arriscado?</summary>
<p>Porque não há como saber se a versão nova está pior. Se a taxa de erro geral é a média das duas versões, um canary de 5% com o dobro de erros quase não move o gráfico.</p>
</details>

<details>
<summary>Com canary por proporção de réplicas, como mandar 2% do tráfego para a versão nova?</summary>
<p>Seriam necessárias 49 réplicas da v1 para 1 da v2. É por isso que a divisão por peso no Ingress, no Gateway API ou num service mesh é a forma usual em produção.</p>
</details>
