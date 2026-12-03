---
title: "Helm: pacotes e templates para Kubernetes"
description: "Como evitar duplicar dezenas de manifests YAML entre ambientes usando charts parametrizados."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/deployments-e-replicasets, kubernetes/configmaps-e-secrets]
related: [kubernetes/argo-concept-e-importance]
fontes:
  - { titulo: "Helm: Guia de início rápido", url: "https://helm.sh/pt/docs/intro/quickstart/" }
  - { titulo: "Helm: The Chart Template Developer's Guide", url: "https://helm.sh/docs/chart_template_guide/" }
  - { titulo: "Helm: helm rollback", url: "https://helm.sh/docs/helm/helm_rollback/" }
---

![Terminal animado com o ciclo de uma release Helm: helm install cria a revisão 1, um upgrade com três réplicas cria a 2, um upgrade com uma tag de imagem inexistente falha por timeout, e helm rollback app-dev 2 volta à última versão boa](./img/helm-rollback.gif)

## Em 30 segundos

- Um **chart** é um pacote de templates de manifests; os **values** preenchem esses templates; uma **release** é o chart instalado com um conjunto de values.
- Cada `install`, `upgrade` ou `rollback` gera uma **revisão** numerada, e o histórico fica guardado no próprio cluster.
- `helm rollback` volta a uma revisão anterior criando uma nova. A falha não é apagada do histórico.

## O problema

Uma aplicação real no Kubernetes tem vários manifests: Deployment, Service, ConfigMap, Ingress, HPA, ServiceAccount. Manter cópias separadas para dev, staging e produção leva a divergência: alguém muda a porta num ambiente e esquece dos outros.

O Helm resolve com templates. Os manifests são escritos uma vez, com variáveis, e cada ambiente só define os valores.

## Chart, values e release

```
meu-app/
├── Chart.yaml        # nome, versão do chart, appVersion
├── values.yaml       # valores padrão
└── templates/
    ├── deployment.yaml
    ├── service.yaml
    └── _helpers.tpl  # trechos reutilizáveis (nomes, labels)
```

Um trecho real do `deployment.yaml` gerado pelo `helm create`:

```yaml
spec:
  {{- if not .Values.autoscaling.enabled }}
  replicas: {{ .Values.replicaCount }}
  {{- end }}
  template:
    spec:
      containers:
        - name: {{ .Chart.Name }}
          image: "{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"
```

O `default .Chart.AppVersion` mostra a diferença entre as duas versões do `Chart.yaml`: `version` é a versão do pacote Helm, `appVersion` é a da aplicação. Com `image.tag` vazio, a imagem usa a `appVersion`.

Ambientes diferentes são só arquivos de values diferentes:

```bash
helm upgrade --install app ./meu-app -f values-prod.yaml
```

```yaml
# values-prod.yaml
replicaCount: 5
image:
  tag: "1.27.3"
resources:
  requests: { cpu: 200m, memory: 256Mi }
```

## Na prática: do install ao rollback

Com Helm 4.3 num cluster [kind](https://kind.sigs.k8s.io/). Antes de instalar qualquer coisa, dá para ver o YAML final sem tocar no cluster:

```console
$ helm create meu-app
Creating meu-app
$ helm template app-dev ./meu-app --set replicaCount=2 | grep -E '^kind:|replicas:'
kind: ServiceAccount
kind: Service
kind: Deployment
  replicas: 2
kind: Pod
```

O `Pod` no fim é o teste de conexão que o `helm create` inclui em `templates/tests/`. Agora o ciclo do GIF:

```console
$ helm install app-dev ./meu-app --wait
STATUS: deployed
REVISION: 1
DESCRIPTION: Install complete

$ helm upgrade app-dev ./meu-app --set replicaCount=3 --wait
REVISION: 2

$ helm upgrade app-dev ./meu-app --set replicaCount=3 --set image.tag=9.99-nao-existe --wait --timeout 40s
Error: UPGRADE FAILED: resource Deployment/default/app-dev-meu-app not ready. status: InProgress, message: Pending termination: 1
context deadline exceeded

$ helm rollback app-dev 2 --wait
Rollback was a success! Happy Helming!

$ helm history app-dev    # colunas resumidas
REVISION  STATUS      DESCRIPTION
1         superseded  Install complete
2         superseded  Upgrade complete
3         failed      Upgrade "app-dev" failed: resource Deployment/default/app-dev-meu-app not ready...
4         deployed    Rollback to 2

$ kubectl get deploy app-dev-meu-app
NAME              READY   UP-TO-DATE   AVAILABLE   AGE
app-dev-meu-app   3/3     3            3           73s
```

O rollback não volta o número da revisão: ele cria a revisão 4 com o conteúdo da 2. A falha continua no histórico, o que ajuda a entender depois o que aconteceu.

Sem o `--wait`, o upgrade com imagem errada teria terminado como `deployed`: o Helm só aplicaria os manifests e sairia, deixando Pods em `ImagePullBackOff`. Num pipeline, o `--wait` é o que transforma um deploy quebrado em erro.

## Onde o Helm guarda as releases

Cada revisão é um Secret no namespace da release:

```console
$ kubectl get secrets -l owner=helm \
    -o custom-columns=NAME:.metadata.name,STATUS:.metadata.labels.status
NAME                            STATUS
sh.helm.release.v1.app-dev.v1   superseded
sh.helm.release.v1.app-dev.v2   superseded
sh.helm.release.v1.app-dev.v3   failed
sh.helm.release.v1.app-dev.v4   deployed
```

Por isso o histórico sobrevive à troca de máquina de quem rodou o comando, e por isso quem pode ler Secrets no namespace também pode ler os values de cada revisão. O Helm guarda no máximo 10 revisões por padrão (`--history-max`).

## Helm 4: o que mudou nos comandos

| Helm 3 | Helm 4 |
|---|---|
| `--atomic` | `--rollback-on-failure`: desfaz sozinho se o upgrade falhar |
| `--force` | `--force-replace` |
| `--wait` só esperava os recursos | `--wait` aceita estratégias: `watcher`, `hookOnly` (padrão), `legacy` |

Com `--rollback-on-failure`, o rollback do laboratório acontece automaticamente, sem ninguém rodar o comando.

## Cuidados

- **Segredos em `values.yaml` vão parar no Git e nos Secrets da release.** Use um gerenciador de segredos ou algo como External Secrets, e deixe o chart só referenciar.
- **`helm upgrade --install`** é idempotente: instala se não existe, atualiza se existe. É o comando que se usa em pipelines.
- **Helm e Kustomize** resolvem o mesmo problema de formas diferentes. O Helm usa templates e um sistema de pacotes com releases; o Kustomize aplica overlays sobre YAML puro. Os dois funcionam com GitOps, e o [[argo-concept-e-importance|Argo CD]] renderiza os dois.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `UPGRADE FAILED ... context deadline exceeded` | Pods não ficaram prontos no tempo do `--wait` | `kubectl get pods` e `describe` dos Pods novos |
| `another operation (install/upgrade/rollback) is in progress` | um comando anterior foi interrompido e a release ficou em `pending-*` | `helm history`; faça rollback para a última `deployed` |
| upgrade "funcionou" e a aplicação está quebrada | upgrade sem `--wait` | adicione `--wait` ou `--rollback-on-failure` |
| valor do `--set` ignorado | chave com nome diferente do `values.yaml` | `helm template` e `helm get values app-dev` |
| `nil pointer evaluating interface` | template acessa uma chave que não existe nos values | defina o valor ou use `default` no template |

## Teste seu entendimento

<details>
<summary>Depois de <code>helm rollback app-dev 2</code>, qual é o número da revisão atual?</summary>
<p>Uma nova, a próxima da sequência (4 no laboratório). O rollback cria uma revisão com o conteúdo da 2, sem apagar as anteriores.</p>
</details>

<details>
<summary>Por que um upgrade com imagem inexistente pode terminar como <code>deployed</code>?</summary>
<p>Sem <code>--wait</code>, o Helm considera o upgrade concluído assim que a API aceita os manifests. Ele não espera os Pods ficarem prontos, então o erro só aparece depois, como <code>ImagePullBackOff</code>.</p>
</details>

<details>
<summary>Como ver o YAML que o chart vai gerar sem instalar nada?</summary>
<p>Com <code>helm template &lt;release&gt; &lt;chart&gt; -f values.yaml</code>, que renderiza localmente. Para conferir contra o cluster, <code>helm upgrade --dry-run</code>.</p>
</details>
