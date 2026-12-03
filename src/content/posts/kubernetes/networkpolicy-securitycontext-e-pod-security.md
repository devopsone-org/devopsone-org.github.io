---
title: "NetworkPolicy, SecurityContext e Pod Security"
description: "Três camadas complementares para reduzir superfície de ataque dentro de um cluster Kubernetes."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/namespaces-e-rbac]
related: [linux/selinux-apparmor-e-hardening, kubernetes/rbac-serviceaccounts-e-permissoes, linux/permissoes-usuarios-e-grupos]
fontes:
  - { titulo: "Kubernetes: Network Policies", url: "https://kubernetes.io/docs/concepts/services-networking/network-policies/" }
  - { titulo: "Kubernetes: Pod Security Standards", url: "https://kubernetes.io/docs/concepts/security/pod-security-standards/" }
  - { titulo: "Kubernetes: Configure a Security Context for a Pod or Container", url: "https://kubernetes.io/docs/tasks/configure-pod-container/security-context/" }
  - { titulo: "ahmetb: Kubernetes Network Policy Recipes", url: "https://github.com/ahmetb/kubernetes-network-policy-recipes" }
---

![Comparação animada dos três níveis do Pod Security: Privileged permite tudo e tem compatibilidade total; Baseline bloqueia container privileged, hostPath e hostNetwork, mas permite root; Restricted também proíbe root, exige drop ALL nas capabilities e seccomp RuntimeDefault, ao custo de exigir ajustes](./img/pod-security-niveis.gif)

## Em 30 segundos

- **NetworkPolicy** decide quem fala com quem pela rede. **SecurityContext** decide com que privilégios o processo roda. **Pod Security Admission** recusa, na entrada, Pods que pedem privilégio demais.
- Por padrão, nenhuma das três está ligada: todo Pod alcança todo Pod, e um container roda como root se a imagem mandar.
- O nível `restricted` do Pod Security é o alvo para workloads comuns. A maior parte das imagens só precisa de ajustes no securityContext para cumpri-lo.

## NetworkPolicy: microssegmentação de rede

Por padrão, todo Pod pode falar com qualquer outro Pod. **NetworkPolicy** define quais comunicações são permitidas: a partir do momento em que um Pod é selecionado por uma política, só passa o que alguma política libera.

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: permitir-so-do-frontend
  namespace: producao
spec:
  podSelector:
    matchLabels:
      app: api
  policyTypes: ["Ingress"]
  ingress:
    - from:
        - podSelector:
            matchLabels:
              app: frontend
      ports:
        - port: 8080
```

A prática recomendada é começar com **default deny** no namespace e liberar explicitamente os fluxos necessários:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny
  namespace: producao
spec:
  podSelector: {}
  policyTypes: ["Ingress", "Egress"]
```

Com `Egress` negado, o Pod também perde o DNS. A primeira política liberada costuma ser a saída para o CoreDNS na porta 53, UDP e TCP.

> NetworkPolicy depende do plugin de rede (CNI). Calico e Cilium a implementam; alguns CNIs simples, não. Sem um CNI compatível, a política é aceita pela API e não filtra nada, sem erro nenhum.

## SecurityContext: privilégios do processo

Define o usuário de execução, as capabilities do Linux e o que o processo pode fazer no filesystem.

```yaml
spec:
  securityContext:
    runAsNonRoot: true
    runAsUser: 1000
    seccompProfile:
      type: RuntimeDefault
  containers:
    - name: app
      securityContext:
        allowPrivilegeEscalation: false
        readOnlyRootFilesystem: true
        capabilities:
          drop: ["ALL"]
```

| Campo | O que faz |
|---|---|
| `runAsNonRoot` | recusa iniciar o container se ele for rodar como UID 0 |
| `runAsUser` | força o UID do processo, independente da imagem |
| `allowPrivilegeEscalation: false` | impede ganhar privilégio via setuid (liga o `no_new_privs` do kernel) |
| `readOnlyRootFilesystem` | o filesystem da imagem fica só leitura; escrita só em volumes montados |
| `capabilities.drop: ["ALL"]` | remove todas as capabilities do Linux |
| `seccompProfile: RuntimeDefault` | filtra syscalls perigosas com o perfil padrão do runtime |

Um container `privileged: true` desliga quase todo o isolamento e enxerga os dispositivos do host. É reservado a agentes de infraestrutura (CNI, drivers de storage), nunca a aplicações.

## Pod Security Standards e o admission

Os três níveis padronizados estão no GIF. O **Pod Security Admission**, embutido no API Server, aplica um nível por namespace com labels, em três modos: `enforce` (recusa), `audit` (registra no log de auditoria) e `warn` (avisa quem aplicou).

```bash
kubectl label namespace producao \
  pod-security.kubernetes.io/enforce=restricted \
  pod-security.kubernetes.io/warn=restricted
```

Para migrar um namespace existente sem quebrar nada, comece com `warn` e `audit`, corrija o que aparecer e só então ligue o `enforce`.

## Na prática: o que cada camada recusa

Num cluster [kind](https://kind.sigs.k8s.io/), um namespace `seguro`. Primeiro, `runAsNonRoot` com uma imagem que roda como root:

```console
$ kubectl -n seguro run nginx-root --image=nginx:1.27 \
    --overrides='{"spec":{"securityContext":{"runAsNonRoot":true}}}'
$ kubectl -n seguro get pod nginx-root
NAME         READY   STATUS                       RESTARTS   AGE
nginx-root   0/1     CreateContainerConfigError   0          25s
$ kubectl -n seguro describe pod nginx-root | grep Error:
  Error: container has runAsNonRoot and image will run as root
```

Agora um Pod com o securityContext completo do exemplo acima, com um `emptyDir` em `/tmp`:

```console
$ kubectl -n seguro exec travado -- sh -c 'id; touch /arquivo; touch /tmp/ok && echo "/tmp gravável"; grep CapEff /proc/self/status'
uid=1000 gid=0(root) groups=0(root)
touch: /arquivo: Read-only file system
/tmp gravável
CapEff:	0000000000000000
```

UID 1000, raiz só leitura, escrita só no volume e nenhuma capability efetiva. Por fim, o admission com o nível `restricted`:

```console
$ kubectl label namespace seguro pod-security.kubernetes.io/enforce=restricted
$ kubectl -n seguro run nginx-2 --image=nginx:1.27
Error from server (Forbidden): pods "nginx-2" is forbidden: violates PodSecurity "restricted:latest":
allowPrivilegeEscalation != false (container "nginx-2" must set securityContext.allowPrivilegeEscalation=false),
unrestricted capabilities (container "nginx-2" must set securityContext.capabilities.drop=["ALL"]),
runAsNonRoot != true (pod or container "nginx-2" must set securityContext.runAsNonRoot=true),
seccompProfile (pod or container "nginx-2" must set securityContext.seccompProfile.type to "RuntimeDefault" or "Localhost")
```

O Pod nem foi criado, e a mensagem lista cada campo que falta. É praticamente o checklist do securityContext. O kind usado não aplica NetworkPolicy com o CNI padrão, por isso a rede ficou de fora deste laboratório.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `CreateContainerConfigError` com `runAsNonRoot` | a imagem roda como root | defina `runAsUser` ou use uma imagem não-root |
| aplicação falha com `Read-only file system` | `readOnlyRootFilesystem` sem volume para escrita | monte um `emptyDir` em `/tmp` ou no diretório de cache |
| NetworkPolicy criada e nada bloqueado | CNI sem suporte a NetworkPolicy | teste com um Pod que deveria ser bloqueado |
| tudo parou depois do default deny | DNS bloqueado pelo Egress | libere a saída para o `kube-dns` na porta 53 |
| deploy recusado com `violates PodSecurity` | namespace em `enforce=restricted` | leia a lista de violações e ajuste o securityContext |

## Teste seu entendimento

<details>
<summary>Uma NetworkPolicy foi aplicada sem erro, mas o tráfego continua passando. O que verificar primeiro?</summary>
<p>Se o CNI do cluster implementa NetworkPolicy. A API aceita o objeto de qualquer forma; quem filtra os pacotes é o plugin de rede.</p>
</details>

<details>
<summary>Qual a diferença entre <code>runAsNonRoot</code> e <code>runAsUser</code>?</summary>
<p><code>runAsNonRoot</code> só verifica e recusa se o processo fosse rodar como root. <code>runAsUser</code> define o UID de fato. É comum usar os dois: um força o usuário, o outro garante que ninguém mude isso para 0.</p>
</details>

<details>
<summary>Como ligar o nível restricted num namespace que já tem workloads, sem derrubar nada?</summary>
<p>Comece com os modos <code>warn</code> e <code>audit</code>, que só avisam e registram. Corrija os Pods apontados e, quando não houver mais violações, ative o <code>enforce</code>.</p>
</details>
