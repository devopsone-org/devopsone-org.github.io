---
title: "ConfigMaps e Secrets"
description: "Como separar configuração e dados sensíveis do código da aplicação no Kubernetes."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/introducao-a-pods]
related: [cloud/doze-fatores-12-factor-app, kubernetes/rbac-serviceaccounts-e-permissoes]
fontes:
  - { titulo: "Kubernetes: ConfigMaps", url: "https://kubernetes.io/pt-br/docs/concepts/configuration/configmap/" }
  - { titulo: "Kubernetes: Secrets", url: "https://kubernetes.io/pt-br/docs/concepts/configuration/secret/" }
  - { titulo: "Kubernetes: Good practices for Kubernetes Secrets", url: "https://kubernetes.io/docs/concepts/security/secrets-good-practices/" }
---

![Comparação animada entre ConfigMap e Secret: no etcd, texto puro contra base64 sem cifra; criptografia e acesso pedem mais cuidado no Secret; os dois atualizam sozinhos quando montados como volume, só mudam com restart quando usados como variável de ambiente, e têm limite de 1 MiB](./img/configmap-vs-secret.gif)

## Em 30 segundos

- **ConfigMap** guarda configuração comum; **Secret** guarda senhas, tokens e chaves. Os dois tiram a configuração de dentro da imagem.
- O Secret fica em **base64**, que é só codificação. Sem encryption at rest no etcd e RBAC restrito, ele não está protegido.
- Montados como **volume**, os dois atualizam sozinhos. Como **variável de ambiente**, só mudam quando o Pod reinicia.

## ConfigMap: configuração desacoplada

Um **ConfigMap** guarda dados não sensíveis (variáveis de ambiente, arquivos de configuração) fora da imagem, permitindo trocar a configuração sem rebuild. É a mesma imagem que roda em homologação e em produção, cada uma com o seu ConfigMap.

```yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-config
data:
  LOG_LEVEL: "info"
  nginx.conf: |
    server {
      listen 8080;
    }
```

Há duas formas de entregar isso ao container:

```yaml
spec:
  containers:
    - name: app
      envFrom:                 # cada chave vira uma variável de ambiente
        - configMapRef:
            name: app-config
      volumeMounts:            # cada chave vira um arquivo em /etc/app
        - name: config
          mountPath: /etc/app
  volumes:
    - name: config
      configMap:
        name: app-config
```

## Secret: dados sensíveis

**Secrets** funcionam como ConfigMaps, mas para dados sensíveis. O valor fica em base64, o que é só uma codificação: qualquer pessoa com acesso de leitura recupera o texto original.

```bash
kubectl create secret generic db-credentials \
  --from-literal=username=admin \
  --from-literal=password='s3nh@'
```

```yaml
spec:
  containers:
    - name: app
      env:
        - name: DB_PASSWORD
          valueFrom:
            secretKeyRef:
              name: db-credentials
              key: password
```

A diferença real entre os dois está no tratamento que o cluster e você dão ao Secret: ele pode ser cifrado no etcd, fica em `tmpfs` (memória) quando montado no nó, e costuma ter regras de RBAC mais restritas.

## Boas práticas de segurança

- Habilite **encryption at rest** no etcd (`EncryptionConfiguration`), de preferência com um KMS externo. Nos clusters gerenciados (EKS, GKE, AKS) isso costuma ser uma opção de configuração.
- Não versione Secrets em Git, nem em base64. Use um cofre externo (Vault, AWS Secrets Manager) com o **External Secrets Operator**, ou cifre antes de versionar com **Sealed Secrets** ou **SOPS**.
- Restrinja com RBAC: `get` ou `list` em `secrets` equivale a ler as credenciais em texto claro. E quem pode criar Pods no namespace consegue montar qualquer Secret dele.
- Prefira montar Secrets como volume. Variáveis de ambiente aparecem em `/proc/<pid>/environ`, em dumps de erro e às vezes em logs.

## Na prática: env var x volume

Precisa de [kind](https://kind.sigs.k8s.io/) e `kubectl`. Crie um ConfigMap e um Pod que o consome das duas formas:

```yaml
# cm.yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: app-config
data:
  LOG_LEVEL: "info"
---
apiVersion: v1
kind: Pod
metadata:
  name: app
spec:
  containers:
    - name: app
      image: busybox:1.36
      command: ["sleep", "3600"]
      envFrom:
        - configMapRef:
            name: app-config
      volumeMounts:
        - name: config
          mountPath: /etc/app
  volumes:
    - name: config
      configMap:
        name: app-config
```

```console
$ kubectl apply -f cm.yaml
$ kubectl exec app -- sh -c 'echo "env=$LOG_LEVEL arquivo=$(cat /etc/app/LOG_LEVEL)"'
env=info arquivo=info

$ kubectl patch configmap app-config -p '{"data":{"LOG_LEVEL":"debug"}}'

$ kubectl exec app -- sh -c 'echo "env=$LOG_LEVEL arquivo=$(cat /etc/app/LOG_LEVEL)"'
env=info arquivo=debug
```

Uns segundos depois do `patch`, o arquivo já mostra `debug`, mas a variável de ambiente continua `info`. Variáveis de ambiente são definidas quando o processo nasce e não mudam depois. A atualização do volume pode levar até cerca de um minuto, conforme o ciclo de sincronização do kubelet. Montagens com `subPath` não recebem atualização nenhuma.

E veja como o base64 protege pouco:

```console
$ kubectl create secret generic db-cred --from-literal=password='s3nh@'
$ kubectl get secret db-cred -o jsonpath='{.data.password}'
czNuaEA=
$ kubectl get secret db-cred -o jsonpath='{.data.password}' | base64 -d
s3nh@
```

Para limpar: `kind delete cluster --name lab`.

Atualizar o arquivo não basta se a aplicação só lê a configuração na inicialização. Nesse caso, ou a aplicação observa o arquivo, ou o deploy reinicia os Pods. Um truque comum no Helm é colocar um hash do ConfigMap numa annotation do template do Pod: mudou a configuração, muda o hash, e o Deployment faz um rollout.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| Pod em `CreateContainerConfigError` | ConfigMap ou Secret referenciado não existe, ou a chave está errada | `kubectl describe pod` |
| mudei o ConfigMap e nada aconteceu | a configuração entra por env var, ou a app só lê no boot | reinicie: `kubectl rollout restart deploy/app` |
| arquivo montado nunca atualiza | o volume usa `subPath` | monte o diretório inteiro |
| senha apareceu num log de erro | Secret entregue como variável de ambiente | monte como arquivo |
| Secret em base64 no repositório Git | tratado como se fosse criptografia | rotacione a credencial e use Sealed Secrets, SOPS ou External Secrets |

## Teste seu entendimento

<details>
<summary>Base64 protege o valor de um Secret?</summary>
<p>Não. É uma codificação reversível com um comando. A proteção vem de encryption at rest no etcd e de RBAC que limite quem lê Secrets.</p>
</details>

<details>
<summary>Você mudou o <code>LOG_LEVEL</code> no ConfigMap e o Pod continua com o valor antigo. Por quê?</summary>
<p>Se a configuração chega como variável de ambiente, ela só muda quando o container reinicia. Se chega como volume, o arquivo atualiza em até cerca de um minuto, mas a aplicação também precisa reler o arquivo.</p>
</details>

<details>
<summary>Um usuário não tem <code>get</code> em Secrets, mas pode criar Pods no namespace. Ele consegue ler uma senha?</summary>
<p>Sim. Ele pode criar um Pod que monta o Secret e imprime o conteúdo. Permissão de criar Pods num namespace dá acesso indireto aos Secrets dele.</p>
</details>
