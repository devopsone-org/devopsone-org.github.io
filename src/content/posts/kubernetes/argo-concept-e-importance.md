---
title: "Conceito de Argo CD"
description: "O que é o Argo CD e seu valor no deploy de aplicações no Kubernetes."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/deployments-e-replicasets, ci-cd/integracao-entrega-e-implantacao-continuas]
related: [kubernetes/helm-pacotes-e-templates, cloud/cicd-estrategias-blue-green-canary-rolling]
fontes:
  - { titulo: "Argo CD Documentation", url: "https://argo-cd.readthedocs.io/en/stable/" }
  - { titulo: "OpenGitOps: os princípios do GitOps", url: "https://opengitops.dev/" }
  - { titulo: "Red Hat: O que é GitOps?", url: "https://www.redhat.com/pt-br/topics/devops/what-is-gitops" }
---

![Animação passo a passo do GitOps: você faz merge de um PR que muda a imagem para v1.5; o Argo CD lê o Git, vê que o cluster ainda roda v1.4 e marca OutOfSync; com auto-sync aplica a diferença; quando alguém escala na mão, ele detecta o drift e desfaz a mudança](./img/gitops-argocd.gif)

## Em 30 segundos

- O **Argo CD** é um controller que roda dentro do cluster e faz o estado do Kubernetes ficar igual ao que está num repositório Git.
- Isso é **GitOps**: o Git é a fonte da verdade, e o deploy acontece por pull, de dentro do cluster, e não por um pipeline empurrando `kubectl apply`.
- Qualquer diferença entre o Git e o cluster vira `OutOfSync`. Com **self-heal**, mudanças feitas na mão são desfeitas sozinhas.

## O que é

O Argo CD é uma aplicação que roda no Kubernetes como um conjunto de controllers. Ele observa repositórios Git com manifestos e compara continuamente o que está declarado lá com o que está rodando no cluster. A unidade de trabalho é a `Application`, que liga uma origem (repositório, caminho, revisão) a um destino (cluster e namespace):

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: guestbook
  namespace: argocd
spec:
  project: default
  source:
    repoURL: https://github.com/argoproj/argocd-example-apps.git
    targetRevision: HEAD
    path: guestbook
  destination:
    server: https://kubernetes.default.svc
    namespace: guestbook
  syncPolicy:
    automated:
      prune: true      # apaga do cluster o que foi removido do Git
      selfHeal: true   # desfaz mudanças feitas fora do Git
    syncOptions:
      - CreateNamespace=true
```

Os manifestos podem vir em vários formatos: YAML puro, Kustomize, Helm charts, Jsonnet ou plugins próprios.

## Por que GitOps

Num pipeline tradicional, o CI tem credenciais do cluster e executa `kubectl apply` ou `helm upgrade`. No GitOps com Argo CD, o fluxo se inverte:

| | Pipeline empurrando (push) | GitOps (pull) |
|---|---|---|
| Quem aplica no cluster | o CI, de fora | o Argo CD, de dentro |
| Credencial do cluster no CI | sim | não |
| Mudança manual no cluster | fica lá, ninguém percebe | vira `OutOfSync` ou é desfeita |
| Rollback | rodar o pipeline antigo | `git revert` |
| Auditoria | logs do CI | histórico do Git |

O CI continua existindo: ele testa, constrói a imagem e atualiza a tag no repositório de manifestos. O que muda é que ele não toca mais no cluster.

## Os dois estados de uma Application

- **Sync status**: o cluster bate com o Git? `Synced` ou `OutOfSync`.
- **Health status**: os recursos estão funcionando? `Healthy`, `Progressing`, `Degraded` ou `Missing`. Um Deployment só é `Healthy` quando o rollout termina.

Uma Application pode estar `Synced` e `Degraded` ao mesmo tempo: o cluster tem exatamente o que o Git pede, mas o que o Git pede não funciona (uma imagem que não existe, por exemplo).

## O que mais ele faz

- Deploy em vários clusters a partir de uma única instância, e `ApplicationSet` para gerar Applications por cluster, ambiente ou diretório.
- Hooks de `PreSync`, `Sync` e `PostSync` (migração de banco antes do deploy, testes depois).
- Integração com SSO (OIDC, LDAP, SAML) e RBAC por projeto, para cada time ver e sincronizar só as suas aplicações.
- Interface web com a árvore de recursos de cada aplicação, diffs e histórico de syncs.
- Métricas para Prometheus e notificações (Slack, e-mail) em mudança de estado.
- Para canary e blue/green com análise automática, o projeto irmão **Argo Rollouts**.

## Na prática: Argo CD no kind

Precisa de [kind](https://kind.sigs.k8s.io/) e `kubectl`:

```bash
kind create cluster --name lab
kubectl create namespace argocd
kubectl apply -n argocd --server-side \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml
kubectl -n argocd rollout status deploy/argocd-repo-server
```

Salve a `Application` do início do post como `app.yaml` e aplique:

```console
$ kubectl apply -f app.yaml
$ kubectl -n argocd get application guestbook
NAME        SYNC STATUS   HEALTH STATUS
guestbook   Synced        Healthy

$ kubectl -n guestbook get deploy
NAME           READY   UP-TO-DATE   AVAILABLE
guestbook-ui   1/1     1            1
```

Agora simule alguém "resolvendo" um problema direto no cluster:

```console
$ kubectl -n guestbook scale deploy guestbook-ui --replicas=5
deployment.apps/guestbook-ui scaled

$ kubectl -n guestbook get deploy guestbook-ui -o jsonpath='{.spec.replicas}'
1
```

Em menos de dois segundos, o self-heal voltou para 1 réplica, porque é isso que está no Git. Para mudar de verdade, a mudança precisa ir para o repositório.

Para abrir a interface web:

```bash
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d
kubectl -n argocd port-forward svc/argocd-server 8080:443
```

Acesse `https://localhost:8080` com o usuário `admin`. Para limpar: `kind delete cluster --name lab`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| Application sempre `OutOfSync` sem ninguém mexer | campo preenchido pelo cluster (por exemplo, `replicas` gerenciado por HPA) | veja o diff na UI; use `ignoreDifferences` |
| `Synced` mas `Degraded` | o manifesto aplicado não funciona | eventos dos Pods, health de cada recurso |
| `ComparisonError` ou falha no repo | URL, branch ou credencial do repositório | `kubectl -n argocd describe application` |
| recurso apagado do Git continua no cluster | `prune` desligado | ative `prune: true` com cuidado |
| hotfix manual sumiu | self-heal ligado | faça a correção no Git |

## Teste seu entendimento

<details>
<summary>Com Argo CD, o pipeline de CI ainda precisa de credenciais do cluster?</summary>
<p>Não. O CI só atualiza o repositório de manifestos. Quem aplica no cluster é o Argo CD, de dentro dele, usando as próprias permissões.</p>
</details>

<details>
<summary>Um Deployment está com HPA e o Argo CD vive marcando <code>OutOfSync</code>. Por quê?</summary>
<p>O HPA muda <code>spec.replicas</code> e o Git declara outro valor. A solução é tirar <code>replicas</code> do manifesto ou configurar <code>ignoreDifferences</code> para esse campo.</p>
</details>

<details>
<summary>Como se faz rollback numa aplicação gerenciada por GitOps?</summary>
<p>Com <code>git revert</code> do commit que causou o problema. O Argo CD detecta a mudança e sincroniza o cluster de volta. Um rollback feito direto no cluster seria desfeito pelo self-heal.</p>
</details>
