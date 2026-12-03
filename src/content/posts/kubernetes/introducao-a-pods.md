---
title: "Introdução a Pods no Kubernetes"
description: "O que é um Pod, por que ele é a menor unidade de deploy e como isso afeta o design de aplicações."
date: 2026-09-26
updatedDate: 2026-12-02
prerequisites: [kubernetes/arquitetura-do-cluster]
related: [kubernetes/deployments-e-replicasets, kubernetes/sidecar-pattern-e-pod-design, kubernetes/probes-e-resource-limits]
fontes:
  - { titulo: "Kubernetes: Pods", url: "https://kubernetes.io/pt-br/docs/concepts/workloads/pods/" }
  - { titulo: "Kubernetes: Pod Lifecycle", url: "https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/" }
  - { titulo: "Ian Lewis: What are Kubernetes Pods anyway?", url: "https://www.ianlewis.org/en/what-are-kubernetes-pods-anyway" }
---

![Máquina de estados animada da vida de um Pod: de Pending vai para Running quando a imagem fica pronta; o container cai e entra em CrashLoopBackOff, espera e reinicia, voltando a Running; por fim termina com exit 0 e o Pod fica Succeeded](./img/pod-ciclo-de-vida.gif)

## Em 30 segundos

- Um **Pod** é a menor unidade que o Kubernetes agenda: um ou mais containers que dividem o mesmo IP, o mesmo `localhost` e os volumes declarados.
- Pods são **descartáveis**. Quando um morre, ninguém o ressuscita; quem cria um substituto é um controlador, como o Deployment.
- O `STATUS` do `kubectl get pods` mistura a **fase** do Pod com o **motivo** de espera do container. `CrashLoopBackOff` e `ImagePullBackOff` são motivos, não fases.

## O que é um Pod?

Um **Pod** é a menor unidade de execução no Kubernetes. Ele agrupa um ou mais containers que compartilham rede e armazenamento.

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: nginx-exemplo
spec:
  containers:
    - name: nginx
      image: nginx:1.27
```

### Por que não rodar containers direto?

O Kubernetes precisa de uma unidade que carregue metadados de agendamento, rede e ciclo de vida. O Pod resolve isso, mesmo quando só existe um container dentro dele: é o Pod que ganha um IP, que é agendado num nó e que tem probes, limites e política de reinício.

Na prática, a maioria dos Pods em produção tem um container principal só, mas o modelo permite [[sidecar-pattern-e-pod-design|sidecars]] (proxy, coletor de log) que precisam viver colados à aplicação.

## Fase do Pod x estado do container

| Fase | Significado |
|---|---|
| `Pending` | aceito pelo cluster, mas ainda não rodando: esperando agendamento ou o download da imagem |
| `Running` | agendado num nó, com pelo menos um container rodando ou reiniciando |
| `Succeeded` | todos os containers terminaram com sucesso e não serão reiniciados |
| `Failed` | todos terminaram e pelo menos um falhou |
| `Unknown` | o kubelet do nó parou de responder |

Dentro da fase, cada container tem um estado (`Waiting`, `Running`, `Terminated`) e, quando está esperando, um motivo. É esse motivo que aparece no `STATUS` quando há problema:

| STATUS | O que está acontecendo |
|---|---|
| `ErrImagePull`, `ImagePullBackOff` | a imagem não foi encontrada ou o registry negou acesso |
| `CrashLoopBackOff` | o container sobe e cai; o kubelet espera cada vez mais antes de tentar de novo (até 5 min) |
| `CreateContainerConfigError` | falta ConfigMap ou Secret, ou o securityContext não bate com a imagem |
| `OOMKilled` | o container passou do limit de memória |
| `Completed` | terminou com exit 0 (fase `Succeeded`) |

A `restartPolicy` decide o que acontece quando o container termina: `Always` (padrão, usada por Deployments), `OnFailure` ou `Never` (comuns em Jobs).

## Na prática: três Pods, três destinos

Num cluster [kind](https://kind.sigs.k8s.io/), três Pods com finais diferentes:

```console
$ kubectl run ok --image=busybox:1.36 --restart=Never -- sh -c 'echo terminei; exit 0'
$ kubectl run crash --image=busybox:1.36 --restart=Always -- sh -c 'echo subi; exit 1'
$ kubectl run imagem-errada --image=nginx:9.99-nao-existe --restart=Never

$ kubectl get pods
NAME            READY   STATUS             RESTARTS      AGE
crash           0/1     CrashLoopBackOff   2 (22s ago)   50s
imagem-errada   0/1     ErrImagePull       0             50s
ok              0/1     Completed          0             50s
```

Agora a fase de cada um:

```console
$ kubectl get pod ok -o jsonpath='{.status.phase}'
Succeeded

$ kubectl get pod crash -o jsonpath='{.status.phase} {.status.containerStatuses[0].lastState.terminated.exitCode}'
Running 1

$ kubectl describe pod imagem-errada | grep -A1 State:
    State:          Waiting
      Reason:       ErrImagePull
```

O Pod `crash` está em `CrashLoopBackOff` e, ao mesmo tempo, na fase `Running`: o Pod continua alocado no nó, e é o container que está esperando para tentar de novo. O código de saída da última tentativa (`1`) e o `kubectl logs crash --previous` são o ponto de partida para descobrir o motivo.

Para limpar: `kubectl delete pod ok crash imagem-errada`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Pending` por minutos | nenhum nó com CPU ou memória para os requests, ou taint sem toleration | `kubectl describe pod` e veja os Events (`FailedScheduling`) |
| `ImagePullBackOff` | tag inexistente, registry privado sem `imagePullSecrets` | Events com `Failed to pull image` |
| `CrashLoopBackOff` | a aplicação cai ao iniciar: config faltando, porta em uso, dependência fora | `kubectl logs <pod> --previous` |
| Pod apagado e não voltou | criado direto, sem controlador | use um Deployment, Job ou StatefulSet |
| IP do Pod mudou e a aplicação quebrou | alguém fixou o IP do Pod em vez de usar um Service | aponte para o nome do Service |

## Teste seu entendimento

<details>
<summary>Um Pod aparece como <code>CrashLoopBackOff</code>. Em que fase ele está?</summary>
<p>Em <code>Running</code>. O CrashLoopBackOff é o motivo pelo qual o container está esperando antes de reiniciar, e não uma fase do Pod.</p>
</details>

<details>
<summary>Você apagou um Pod criado com <code>kubectl run</code> e ele não voltou. Por quê?</summary>
<p>Porque nenhum controlador era dono dele. Pods sozinhos não se recriam; quem mantém o número de réplicas é um ReplicaSet, normalmente gerenciado por um Deployment.</p>
</details>

<details>
<summary>Onde procurar a causa de um container que reinicia sem parar?</summary>
<p>No log da execução anterior, com <code>kubectl logs &lt;pod&gt; --previous</code>, e no <code>Last State</code> do <code>kubectl describe pod</code>, que mostra o código de saída e o motivo, como <code>OOMKilled</code>.</p>
</details>
