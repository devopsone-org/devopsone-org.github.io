---
title: "Sidecar pattern e design de Pods multi-container"
description: "Quando faz sentido colocar mais de um container no mesmo Pod, e o que eles compartilham entre si."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/introducao-a-pods]
related: [cloud/observabilidade-metricas-logs-traces, kubernetes/probes-e-resource-limits]
fontes:
  - { titulo: "Kubernetes Blog: Patterns for Composite Containers", url: "https://kubernetes.io/blog/2015/06/the-distributed-system-toolkit-patterns/" }
  - { titulo: "Kubernetes: Sidecar Containers", url: "https://kubernetes.io/docs/concepts/workloads/pods/sidecar-containers/" }
  - { titulo: "Microsoft Learn: Padrão Sidecar", url: "https://learn.microsoft.com/pt-br/azure/architecture/patterns/sidecar" }
---

![Diagrama animado de um Pod com sidecars: o cliente chega ao container proxy, que repassa para a app por localhost; a app grava logs num volume emptyDir, de onde o container log-shipper lê e envia para o Loki, fora do Pod](./img/sidecar-pod.gif)

## Em 30 segundos

- Containers do mesmo Pod dividem **IP, `localhost` e os volumes** declarados. Isso permite separar responsabilidades em processos diferentes que funcionam como uma unidade.
- **Sidecar** é o container auxiliar que estende a aplicação: proxy, coletor de logs, sincronizador de configuração.
- A regra para decidir: se os dois precisam escalar e ser implantados juntos, sempre, vão no mesmo Pod. Se não, Pods separados.

## O que containers do mesmo Pod compartilham

O Kubernetes agenda **Pods**, não containers. Tudo o que está dentro de um Pod vai para o mesmo nó e divide:

| Compartilhado | Separado |
|---|---|
| endereço IP e portas (namespace de rede) | filesystem da imagem |
| `localhost` | processos (por padrão) |
| volumes montados por mais de um container | limits de CPU e memória |
| destino: mesmo nó, mesmo ciclo do Pod | reinício: cada container reinicia sozinho |

Como a rede é a mesma, dois containers não podem escutar na mesma porta. E como o filesystem é separado, a troca de arquivos acontece por um volume, normalmente um `emptyDir`, que nasce e morre com o Pod.

## Os padrões mais comuns

- **Sidecar**: estende a aplicação sem mudar o código dela. O proxy de um service mesh (Envoy no Istio), o coletor que envia logs, o agente que renova certificados.
- **Ambassador**: um proxy de saída. A aplicação fala com `localhost`, e o ambassador cuida de descobrir, autenticar e conectar no serviço externo.
- **Adapter**: traduz a saída da aplicação para um formato padrão, como um exporter que transforma métricas próprias em formato Prometheus.
- **Init container**: roda até o fim **antes** dos containers principais. Serve para migrar schema, esperar uma dependência ou baixar arquivos.

## Na prática: localhost e volume compartilhado

Um Pod com dois containers, num cluster [kind](https://kind.sigs.k8s.io/). O `web` serve HTTP na porta 8080; o `cliente` chama `localhost`:

```console
$ kubectl exec duo -c cliente -- wget -qO- http://localhost:8080
ola do container web
```

Agora o caso clássico. A aplicação grava um log num `emptyDir`, e um sidecar lê o mesmo arquivo. Para ver o que acontece quando um dos dois falha, a aplicação processa 5 pedidos e sai com erro:

```yaml
spec:
  containers:
    - name: app
      image: busybox:1.36
      command: ["sh", "-c", "for i in 1 2 3 4 5; do echo \"pedido $i processado\" >> /var/log/app/app.log; sleep 2; done; exit 1"]
      volumeMounts:
        - { name: logs, mountPath: /var/log/app }
    - name: log-shipper
      image: busybox:1.36
      command: ["sh", "-c", "tail -n +1 -F /var/log/app/app.log"]
      volumeMounts:
        - { name: logs, mountPath: /var/log/app, readOnly: true }
  volumes:
    - name: logs
      emptyDir: {}
```

```console
$ kubectl logs app-com-sidecar -c log-shipper | tail -3
pedido 3 processado
pedido 4 processado
pedido 5 processado

$ kubectl get pod app-com-sidecar
NAME              READY   STATUS    RESTARTS     AGE
app-com-sidecar   2/2     Running   1 (9s ago)   32s

$ kubectl get pod app-com-sidecar \
    -o jsonpath='{range .status.containerStatuses[*]}{.name} restarts={.restartCount} ready={.ready}{"\n"}{end}'
app restarts=1 ready=true
log-shipper restarts=0 ready=true
```

Só o container `app` reiniciou. O `log-shipper` seguiu vivo e continuou lendo o arquivo, que sobreviveu ao reinício porque está no `emptyDir`. O volume só é apagado quando o Pod inteiro é removido.

## Sidecars nativos

Até o Kubernetes 1.28, sidecar era só um container comum na lista, com dois problemas: ele podia subir **depois** da aplicação, e num Job o Pod nunca terminava, porque o sidecar continuava rodando.

A solução é declarar o sidecar como init container com `restartPolicy: Always`:

```yaml
spec:
  initContainers:
    - name: log-shipper
      image: busybox:1.36
      restartPolicy: Always
      command: ["sh", "-c", "tail -n +1 -F /var/log/app/app.log"]
  containers:
    - name: app
      image: minha-app:1.0
```

Assim ele sobe antes da aplicação, fica rodando junto e é encerrado depois dela. O recurso foi alpha no 1.28, ficou habilitado por padrão no 1.29 e virou estável no 1.33.

## Quando não usar

Coloque dois componentes no mesmo Pod só se eles precisam estar sempre juntos. Uma API e o banco de dados dela não se encaixam: escalam de forma diferente, e réplicas extras da API criariam bancos extras. Componentes que podem escalar sozinhos ou têm versões independentes vão em Deployments separados, conversando por um [[services-e-tipos|Service]].

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `address already in use` num dos containers | dois containers tentando a mesma porta | revise as portas: a rede do Pod é uma só |
| Job nunca termina | sidecar comum continua rodando depois da tarefa | use sidecar nativo (`initContainers` com `restartPolicy: Always`) |
| aplicação falha porque o proxy ainda não subiu | ordem de inicialização dos containers comuns não é garantida | sidecar nativo ou retry na aplicação |
| logs com `-c` errado ou vazios | `kubectl logs` sem `-c` num Pod multi-container | `kubectl logs <pod> -c <container>` |
| Pod despejado por memória | soma dos limits do sidecar e da app maior que o previsto | requests e limits em **cada** container |

## Teste seu entendimento

<details>
<summary>Como dois containers do mesmo Pod trocam arquivos?</summary>
<p>Por um volume declarado no Pod e montado nos dois, normalmente um <code>emptyDir</code>. O filesystem da imagem de cada container é separado.</p>
</details>

<details>
<summary>No laboratório, a aplicação caiu. O que aconteceu com o sidecar?</summary>
<p>Nada. O kubelet reiniciou só o container que falhou. O sidecar continuou rodando e o arquivo de log sobreviveu, porque o <code>emptyDir</code> vive enquanto o Pod existir.</p>
</details>

<details>
<summary>Uma API e o Redis que ela usa como cache devem ficar no mesmo Pod?</summary>
<p>Normalmente não. Se a API escalar para 5 réplicas, viram 5 caches separados. O cache compartilhado vai num Deployment ou StatefulSet próprio, atrás de um Service.</p>
</details>
