---
title: "ServiceAccounts: a identidade dos workloads no Kubernetes"
description: "Como Pods se autenticam contra a API do Kubernetes, e por que a conta default nunca deveria ter privilégios elevados."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/namespaces-e-rbac]
related: [kubernetes/networkpolicy-securitycontext-e-pod-security, kubernetes/argo-concept-e-importance]
fontes:
  - { titulo: "Kubernetes: Service Accounts", url: "https://kubernetes.io/docs/concepts/security/service-accounts/" }
  - { titulo: "Kubernetes: Configure Service Accounts for Pods", url: "https://kubernetes.io/docs/tasks/configure-pod-container/configure-service-account/" }
  - { titulo: "Kubernetes: Using RBAC Authorization", url: "https://kubernetes.io/docs/reference/access-authn-authz/rbac/" }
---

![Terminal animado: um RoleBinding liga a ServiceAccount leitor-config a uma Role que só lê ConfigMaps; kubectl auth can-i list configmaps responde yes e kubectl auth can-i list secrets responde no](./img/serviceaccount-can-i.gif)

## Em 30 segundos

- **ServiceAccount** é a identidade de um Pod perante a API do Kubernetes. Usuários são pessoas; ServiceAccounts são workloads.
- Todo namespace tem uma conta `default`, usada por qualquer Pod que não declare outra. Permissão dada a ela vale para todos os Pods do namespace.
- Crie uma ServiceAccount por workload que fala com a API, e desligue a montagem do token nos que não falam.

## Usuário humano x ServiceAccount

O RBAC autoriza dois tipos de identidade:

| | Usuário | ServiceAccount |
|---|---|---|
| Quem é | uma pessoa | um workload |
| Existe no cluster? | não: vem do certificado ou do OIDC | sim: é um objeto do namespace |
| Como se autentica | certificado, token OIDC | token assinado pelo API Server |
| Nome no RBAC | `joao@empresa.com` | `system:serviceaccount:<ns>:<nome>` |

Aplicações que só servem HTTP não precisam de ServiceAccount própria. Ela importa para quem conversa com a API: operadores, controladores de CI/CD como o [[argo-concept-e-importance|Argo CD]], coletores de métricas, jobs que criam recursos.

## A conta default e o token montado

Por padrão, o kubelet monta no Pod um token da ServiceAccount, junto com o certificado da CA do cluster e o namespace:

```
/var/run/secrets/kubernetes.io/serviceaccount/
├── ca.crt
├── namespace
└── token
```

Esse token é um JWT com prazo, renovado automaticamente pelo kubelet. Quem lê esse arquivo fala com a API em nome do Pod, então uma falha de leitura de arquivos na aplicação (um path traversal, por exemplo) vira acesso ao cluster com as permissões daquela ServiceAccount.

Duas defesas simples:

```yaml
# Pod que não fala com a API: nada de token
spec:
  automountServiceAccountToken: false
```

```yaml
# Pod que fala: identidade própria, permissão mínima
apiVersion: v1
kind: ServiceAccount
metadata:
  name: leitor-config
  namespace: time-pagamentos
---
spec:
  serviceAccountName: leitor-config
```

Para gerar um token temporário fora de um Pod, para um script ou um teste, use `kubectl create token leitor-config --duration=10m`. Os Secrets de token sem prazo, comuns em tutoriais antigos, não são mais criados automaticamente desde o Kubernetes 1.24.

## Na prática: o que a ServiceAccount pode e não pode

A ServiceAccount, uma Role que só lê ConfigMaps e o binding entre as duas:

```console
$ kubectl -n time-pagamentos create serviceaccount leitor-config
$ kubectl -n time-pagamentos create role leitor-configmaps --verb=get,list --resource=configmaps
$ kubectl -n time-pagamentos create rolebinding leitor-config-bind \
    --role=leitor-configmaps --serviceaccount=time-pagamentos:leitor-config
```

O `auth can-i` responde pela ServiceAccount, sem precisar de Pod:

```console
$ SA=system:serviceaccount:time-pagamentos:leitor-config
$ kubectl -n time-pagamentos auth can-i list configmaps --as=$SA
yes
$ kubectl -n time-pagamentos auth can-i delete configmaps --as=$SA
no
$ kubectl -n time-pagamentos auth can-i list secrets --as=$SA
no
$ kubectl -n default auth can-i list configmaps --as=$SA
no
```

Agora de dentro de um Pod que usa essa ServiceAccount (`serviceAccountName: leitor-config`, imagem `curlimages/curl`), chamando a API com o token montado:

```console
$ kubectl -n time-pagamentos exec cliente-api -- sh -c '
    T=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)
    C=/var/run/secrets/kubernetes.io/serviceaccount/ca.crt
    A=https://kubernetes.default.svc/api/v1/namespaces/time-pagamentos
    curl -s --cacert $C -H "Authorization: Bearer $T" $A/configmaps/app-config | grep MODO
    curl -s --cacert $C -H "Authorization: Bearer $T" $A/secrets | grep -E "message|code"'
    "MODO": "producao"
  "message": "secrets is forbidden: User \"system:serviceaccount:time-pagamentos:leitor-config\" cannot list resource \"secrets\" in API group \"\" in the namespace \"time-pagamentos\"",
  "code": 403
```

O ConfigMap veio; os Secrets, não. A mensagem de erro diz exatamente quem tentou, o quê, em qual recurso e em qual namespace, o que facilita ajustar a Role sem chutar.

## Role, RoleBinding e o fluxo completo

```
Pod ──usa──→ ServiceAccount ──RoleBinding──→ Role ──define──→ verbos sobre recursos
```

- A **Role define** o conjunto de permissões.
- O **RoleBinding conecta** essa Role a um subject (usuário, grupo ou ServiceAccount).

RBAC controla **o que** uma identidade pode fazer depois de autenticada. Autenticação (provar quem é) e NetworkPolicy (quem fala com quem pela rede) são outras camadas, e misturar as três é um erro comum ao desenhar a segurança do cluster.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| aplicação recebe 403 da API | a ServiceAccount do Pod não tem a Role | `kubectl get pod -o jsonpath='{.spec.serviceAccountName}'` e `auth can-i --as=` |
| `serviceaccount "x" not found` ao criar o Pod | a ServiceAccount não existe naquele namespace | `kubectl get sa -n ...` |
| qualquer Pod do namespace consegue apagar recursos | permissão concedida à conta `default` | `kubectl get rolebindings -o wide` e procure `default` |
| token antigo em Secret circulando em scripts | token sem prazo criado à mão | prefira `kubectl create token` com `--duration` |
| ferramenta de CI com `cluster-admin` | binding amplo "para funcionar" | restrinja por namespace e verbo |

## Teste seu entendimento

<details>
<summary>Um Pod sem <code>serviceAccountName</code> usa qual identidade?</summary>
<p>A ServiceAccount <code>default</code> do próprio namespace. Por isso dar permissões a ela equivale a dá-las a todo Pod do namespace que não declare outra conta.</p>
</details>

<details>
<summary>Um Pod que só serve HTTP precisa do token da ServiceAccount montado?</summary>
<p>Não. Com <code>automountServiceAccountToken: false</code>, o token não é montado e uma eventual falha na aplicação não dá acesso à API do cluster.</p>
</details>

<details>
<summary>Como testar as permissões de uma ServiceAccount sem criar um Pod?</summary>
<p>Com <code>kubectl auth can-i &lt;verbo&gt; &lt;recurso&gt; --as=system:serviceaccount:&lt;ns&gt;:&lt;nome&gt; -n &lt;ns&gt;</code>. O comando simula a identidade e responde yes ou no.</p>
</details>
