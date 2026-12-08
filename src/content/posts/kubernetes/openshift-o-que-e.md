---
title: "OpenShift: a plataforma da Red Hat sobre o Kubernetes"
description: "A plataforma de containers da Red Hat, os recursos que ela empacota sobre o Kubernetes e onde ela ajuda no dia a dia."
date: 2026-12-08
prerequisites: [kubernetes/arquitetura-do-cluster]
related: [kubernetes/namespaces-e-rbac, kubernetes/horizontal-pod-autoscaler, kubernetes/argo-concept-e-importance]
fontes:
  - { titulo: "RTM: OpenShift, o que é, para que serve e quais as vantagens?", url: "https://rtm.net.br/openshift/" }
  - { titulo: "Red Hat: OpenShift and Kubernetes, what's the difference?", url: "https://www.redhat.com/en/blog/openshift-and-kubernetes-whats-difference" }
  - { titulo: "Red Hat: Red Hat OpenShift vs. OKD", url: "https://www.redhat.com/en/topics/containers/red-hat-openshift-okd" }
  - { titulo: "Red Hat: About monitoring (OpenShift 4.21)", url: "https://docs.redhat.com/en/documentation/monitoring_stack_for_red_hat_openshift/4.21/html-single/about_monitoring/" }
  - { titulo: "Red Hat: Automatically scaling pods with the horizontal pod autoscaler", url: "https://docs.redhat.com/zh-cn/documentation/openshift_container_platform/4.5/html/nodes/nodes-pods-autoscaling" }
  - { titulo: "CNCF: Annual Cloud Native Survey 2025", url: "https://www.cncf.io/announcements/2026/01/20/kubernetes-established-as-the-de-facto-operating-system-for-ai-as-production-use-hits-82-in-2025/" }
---

![Grade animada com nove cartões dos recursos do OpenShift: orquestração com Kubernetes no centro (em destaque), API, build e CI/CD, isolamento com RBAC, escalabilidade, catálogo de serviços, monitoramento, ecossistema Red Hat e multi-cloud](./img/openshift-recursos.gif)

## Resumo rápido

- O **OpenShift** é a plataforma da Red Hat para desenvolver, implantar e gerenciar aplicações em containers.
- O núcleo dele é o **Kubernetes**. O OpenShift adiciona uma camada de abstração e recursos extras para facilitar o uso por empresas e times de desenvolvimento.
- Entre esses recursos estão build e CI/CD integrados, RBAC, catálogo de serviços, monitoramento e logging, e suporte a nuvens públicas e privadas.

## O problema

Containers empacotam a aplicação junto com as dependências. Para rodar muitos deles em vários servidores é preciso um orquestrador, e o mais usado é o [[arquitetura-do-cluster|Kubernetes]], projeto de código aberto criado originalmente no Google. Na pesquisa anual da CNCF de 2025, 82% de quem usa containers roda Kubernetes em produção.

O Kubernetes é eficaz, só que implantar e manter um cluster pede bastante conhecimento. O OpenShift entra aí: ele usa o Kubernetes como base e acrescenta uma camada de abstração e recursos extras para facilitar o uso.

## Como o OpenShift funciona

O OpenShift não substitui o Kubernetes. O cluster continua sendo Kubernetes, e a plataforma soma recursos em volta dele:

| Recurso | O que faz |
|---|---|
| Orquestração de containers | O Kubernetes cuida de implantação, escala, automação e balanceamento de carga entre os servidores do cluster |
| API | Desenvolvedores e administradores automatizam implantação, escala e gerenciamento de recursos |
| Build e CI/CD | Ferramentas integradas para construir, testar e implantar, com pipelines de integração e entrega contínuas |
| Isolamento e segurança | Containers isolados entre si e controle de acesso baseado em funções ([[namespaces-e-rbac\|RBAC]]) |
| Escalabilidade e recursos | Escala horizontal, replicando a aplicação em vários servidores, e gestão de CPU e memória |
| Catálogo de serviços | Serviços prontos, como bancos de dados e servidores web, para implantar rápido |
| Monitoramento e logging | Integração com ferramentas de monitoramento e de logs |
| Ecossistema Red Hat | Integração com Red Hat Enterprise Linux, Red Hat Marketplace e serviços de suporte |
| Portabilidade | Roda em nuvens públicas e privadas |

O monitoramento é um bom exemplo: o OpenShift já vem com uma pilha baseada em Prometheus e Alertmanager instalada e atualizada pela própria plataforma.

## Onde ele ajuda: o exemplo do setor financeiro

O texto da RTM usa o mercado financeiro como caso, porque é um setor com picos de carga, entregas frequentes e muita regulação.

**Escalabilidade.** Um banco on-line pode ver o volume de transações subir de repente por causa de um evento econômico. Com escala automática, a plataforma aumenta os recursos para atender ao pico, usando o mesmo [[horizontal-pod-autoscaler|HPA]] do Kubernetes.

**Automação.** Um app bancário que recebe atualizações com frequência se beneficia de pipelines de entrega contínua. Tarefas repetitivas saem das mãos do time e o ciclo entre desenvolver e implantar fica mais curto.

**Segurança.** Isolamento de containers, políticas de acesso granulares, integração com soluções de segurança e auditoria de acesso ajudam a cumprir regras de segurança e privacidade.

Além disso, o texto da RTM cita menos burocracia para a equipe de TI, facilidade para criar ambientes de teste e um ciclo de atualização mais rápido.

## Cuidados

- **OpenShift é Kubernetes por baixo.** Pod, Deployment, Service e RBAC continuam valendo. Aprender o Kubernetes primeiro facilita entender o que a plataforma está automatizando.
- **OpenShift é um produto pago.** A Red Hat vende o OpenShift por assinatura, com suporte incluído. A versão comunitária e gratuita é o OKD, projeto upstream do OpenShift. A fonte principal deste post é de um parceiro Red Hat e não fala de custo.
- **Há recursos que só existem no OpenShift.** O Route, por exemplo, expõe um Service para fora do cluster e é uma alternativa própria ao Ingress do Kubernetes. Manifests que usam esses recursos não rodam do mesmo jeito em outro cluster.

## Teste seu entendimento

<details>
<summary>Qual é a relação entre OpenShift e Kubernetes?</summary>
<p>O Kubernetes é o núcleo de orquestração do OpenShift. A plataforma adiciona uma camada de abstração e recursos extras, como build e CI/CD, catálogo de serviços e monitoramento.</p>
</details>

<details>
<summary>Por que uma empresa escolheria OpenShift em vez de montar o próprio cluster Kubernetes?</summary>
<p>Porque implantar e manter Kubernetes exige bastante conhecimento, e o OpenShift entrega integradas as peças que normalmente seriam escolhidas e configuradas à parte.</p>
</details>

<details>
<summary>Que recurso do OpenShift ajuda um banco on-line num pico de transações?</summary>
<p>A escalabilidade horizontal com escala automática: a aplicação é replicada em mais servidores e os recursos crescem conforme a demanda.</p>
</details>
