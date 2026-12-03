---
title: "Namespaces e RBAC"
description: "Isolamento lógico de recursos e controle de acesso granular no cluster."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/arquitetura-do-cluster]
related: [kubernetes/rbac-serviceaccounts-e-permissoes, kubernetes/networkpolicy-securitycontext-e-pod-security]
fontes:
  - { titulo: "Kubernetes: Namespaces", url: "https://kubernetes.io/pt-br/docs/concepts/overview/working-with-objects/namespaces/" }
  - { titulo: "Kubernetes: Using RBAC Authorization", url: "https://kubernetes.io/docs/reference/access-authn-authz/rbac/" }
  - { titulo: "Kubernetes: Resource Quotas", url: "https://kubernetes.io/docs/concepts/policy/resource-quotas/" }
---

![Diagrama animado de RBAC: o usuário joao@empresa.com chega a um RoleBinding ligado à Role leitor-pods; a partir dele, get e list de pods no namespace time-pagamentos são permitidos, enquanto delete de pods e acesso a pods de outro namespace aparecem bloqueados em vermelho](./img/rbac-cadeia.gif)

## Em 30 segundos

- **Namespace** é um escopo de nomes dentro do cluster, usado para separar times e ambientes. Não isola rede nem segurança por si só.
- **RBAC** liga uma identidade (usuário, grupo ou ServiceAccount) a um conjunto de permissões. Tudo começa negado; só existe o que algum binding concede.
- Uma **ResourceQuota** por namespace impede que um time consuma o cluster inteiro.

## Namespaces: dividindo o cluster

Um **Namespace** cria um escopo lógico para nomes de recursos, permitindo vários times ou ambientes (dev, staging, prod) no mesmo cluster sem colisão de nomes.

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: time-pagamentos
```

```bash
kubectl get pods -n time-pagamentos
kubectl config set-context --current --namespace=time-pagamentos
```

Nem tudo pertence a um namespace. Nodes, PersistentVolumes, StorageClasses, ClusterRoles e os próprios Namespaces são globais; Pods, Services, Deployments, ConfigMaps e Secrets são *namespaced*. O próprio cluster responde qual é qual:

```console
$ kubectl api-resources --namespaced=false
NAME                SHORTNAMES   APIVERSION                       NAMESPACED   KIND
namespaces          ns           v1                               false        Namespace
nodes               no           v1                               false        Node
persistentvolumes   pv           v1                               false        PersistentVolume
clusterroles                     rbac.authorization.k8s.io/v1     false        ClusterRole
storageclasses      sc           storage.k8s.io/v1                false        StorageClass
```

Pods de namespaces diferentes continuam se alcançando pela rede. Para isolar o tráfego, é preciso uma [[networkpolicy-securitycontext-e-pod-security|NetworkPolicy]].

## RBAC: quem pode fazer o quê

São quatro objetos, em dois pares:

| | Define permissões | Concede a alguém |
|---|---|---|
| Num namespace | **Role** | **RoleBinding** |
| No cluster todo | **ClusterRole** | **ClusterRoleBinding** |

Uma regra é a combinação de grupo de API, recurso e verbo:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  namespace: time-pagamentos
  name: leitor-pods
rules:
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list", "watch"]
```

O **RoleBinding** associa a Role a um usuário, grupo ou ServiceAccount:

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: leitor-pods-binding
  namespace: time-pagamentos
subjects:
  - kind: User
    name: joao@empresa.com
    apiGroup: rbac.authorization.k8s.io
roleRef:
  kind: Role
  name: leitor-pods
  apiGroup: rbac.authorization.k8s.io
```

RBAC só soma: não existe regra de negação. Se nenhuma Role concede `delete pods`, o pedido é negado. Isso torna o modelo fácil de auditar e impossível de "bloquear uma exceção".

## Na prática: quota por namespace

Um namespace com no máximo 2 Pods e meio núcleo de CPU reservado:

```yaml
apiVersion: v1
kind: ResourceQuota
metadata:
  name: limite-time
  namespace: time-pagamentos
spec:
  hard:
    pods: "2"
    requests.cpu: "500m"
    requests.memory: 512Mi
```

Criando três Pods com requests de 100m e 64Mi, num cluster [kind](https://kind.sigs.k8s.io/):

```console
$ kubectl -n time-pagamentos run p1 ...
pod/p1 created
$ kubectl -n time-pagamentos run p2 ...
pod/p2 created
$ kubectl -n time-pagamentos run p3 ...
Error from server (Forbidden): pods "p3" is forbidden: exceeded quota: limite-time, requested: pods=1, used: pods=2, limited: pods=2

$ kubectl -n time-pagamentos describe quota limite-time
Resource         Used   Hard
--------         ----   ----
pods             2      2
requests.cpu     200m   500m
requests.memory  128Mi  512Mi
```

A quota é checada na admissão: o terceiro Pod nem chega a existir. Com uma quota de CPU ou memória ativa, todo Pod do namespace **precisa** declarar requests, senão também é recusado. Um `LimitRange` no namespace resolve isso preenchendo valores padrão.

## Boas práticas

- Menor privilégio: comece com `get`, `list` e `watch` e só adicione `create`, `update` e `delete` quando necessário.
- Use `ClusterRole` + `RoleBinding` (e não `ClusterRoleBinding`) para reaproveitar uma Role em vários namespaces sem dar acesso ao cluster inteiro.
- Conceda a **grupos** do provedor de identidade (OIDC), não a pessoas uma a uma. Quem sai do time perde o acesso ao sair do grupo.
- Teste antes de liberar: `kubectl auth can-i delete pods --as=joao@empresa.com -n time-pagamentos`.
- `verbs: ["*"]` e `resources: ["*"]` numa Role de time quase sempre são um erro. E `list secrets` dá acesso ao conteúdo de todos os Secrets do namespace.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `forbidden: User "..." cannot list resource "pods"` | nenhuma Role concede o verbo naquele namespace | `kubectl auth can-i list pods --as=... -n ...` |
| permissão funciona num namespace e não em outro | RoleBinding criado só no primeiro | `kubectl get rolebindings -A` filtrando pelo subject |
| `exceeded quota` | o namespace atingiu o limite da ResourceQuota | `kubectl describe quota -n ...` |
| `must specify requests.cpu` | quota de CPU ativa e Pod sem requests | adicione requests ou um LimitRange |
| todos os devs viraram admin | `ClusterRoleBinding` para `cluster-admin` "temporário" | `kubectl get clusterrolebindings -o wide` |

## Teste seu entendimento

<details>
<summary>Dois Pods em namespaces diferentes conseguem se comunicar pela rede?</summary>
<p>Sim, por padrão. Namespace separa nomes e permissões de API, não tráfego. Para bloquear, é preciso NetworkPolicy com um CNI que a implemente.</p>
</details>

<details>
<summary>Como dar a mesma permissão de leitura em 10 namespaces sem conceder acesso ao cluster todo?</summary>
<p>Crie uma ClusterRole com as regras e um RoleBinding em cada namespace apontando para ela. A ClusterRole é só o molde; o escopo vem do RoleBinding.</p>
</details>

<details>
<summary>É possível criar uma regra RBAC que negue <code>delete pods</code> para um usuário que já tem acesso de admin?</summary>
<p>Não. RBAC é só aditivo, sem regras de negação. Para restringir, é preciso tirar o binding amplo e conceder só o necessário. Bloqueios específicos ficam com admission policies.</p>
</details>
