---
title: "Armazenamento persistente: Volumes, PV e PVC"
description: "Como dados sobrevivem à recriação de Pods usando Volumes, PersistentVolume e PersistentVolumeClaim."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/introducao-a-pods]
related: [kubernetes/statefulset-daemonset-job-cronjob, kubernetes/cni-csi-cri-interfaces-do-kubernetes, docker/redes-e-volumes-no-docker]
fontes:
  - { titulo: "Kubernetes: Persistent Volumes", url: "https://kubernetes.io/docs/concepts/storage/persistent-volumes/" }
  - { titulo: "Kubernetes: Storage Classes", url: "https://kubernetes.io/docs/concepts/storage/storage-classes/" }
  - { titulo: "Kubernetes Blog: Introducing Single Pod Access Mode for PersistentVolumes", url: "https://kubernetes.io/blog/2021/09/13/read-write-once-pod-access-mode-alpha/" }
---

![Pilha animada das camadas de armazenamento no Kubernetes, de cima para baixo: Pod que monta o volume, PVC com o pedido de 10Gi, PV com o volume real, StorageClass que diz como criar o disco, driver CSI que fala com o storage e o disco onde os bytes moram](./img/storage-camadas.gif)

## Em 30 segundos

- O filesystem do container some com ele. Para persistir dados, o Kubernetes separa o **pedido** (PVC) do **volume real** (PV).
- Com uma **StorageClass**, o PV e o disco são criados sozinhos quando o PVC aparece. Isso é provisionamento dinâmico.
- `ReadWriteOnce` monta num nó por vez. `ReadWriteMany` exige um storage que suporte acesso compartilhado.

## O problema

O filesystem de um container é efêmero: quando o Pod morre, o que foi escrito nele some. Para dados que precisam sobreviver (bancos, uploads, filas), o Kubernetes desacopla o armazenamento do ciclo de vida do Pod em camadas, como mostra o GIF.

A divisão também separa responsabilidades: o time da aplicação pede "10Gi de disco rápido" num PVC, e o time de plataforma define, na StorageClass, o que "disco rápido" significa naquele cluster.

## Volumes efêmeros

Nem todo volume é persistente. Alguns vivem só enquanto o Pod existe:

- `emptyDir`: diretório vazio, compartilhado entre os containers do Pod. Bom para cache e arquivos temporários; com `medium: Memory`, vira `tmpfs`.
- `configMap` e `secret`: arquivos de configuração.
- `hostPath`: um diretório do nó. Evite em aplicações: prende o Pod ao nó e dá acesso ao filesystem do host.

## PersistentVolume (PV)

Representa um volume real no cluster: um disco da nuvem, um compartilhamento NFS, um volume Ceph. Pode ser criado à mão por um administrador ou automaticamente por uma StorageClass.

```yaml
apiVersion: v1
kind: PersistentVolume
metadata:
  name: pv-nfs
spec:
  capacity:
    storage: 10Gi
  accessModes:
    - ReadWriteMany
  persistentVolumeReclaimPolicy: Retain
  nfs:
    server: nfs.interno.exemplo
    path: /exports/dados
```

O PV é um recurso do cluster, sem namespace.

## PersistentVolumeClaim (PVC)

É o pedido feito pela aplicação, sem precisar saber onde nem como o volume existe. Fica no namespace da aplicação.

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: pvc-dados
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 10Gi
  storageClassName: gp3
```

## Usando no Pod

```yaml
spec:
  containers:
    - name: app
      volumeMounts:
        - mountPath: /data
          name: dados
  volumes:
    - name: dados
      persistentVolumeClaim:
        claimName: pvc-dados
```

## StorageClass e provisionamento dinâmico

Em vez de criar PVs à mão, uma **StorageClass** faz o PVC disparar a criação do disco. Na AWS, com o driver CSI do EBS:

```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: gp3
provisioner: ebs.csi.aws.com
parameters:
  type: gp3
  encrypted: "true"
reclaimPolicy: Delete
volumeBindingMode: WaitForFirstConsumer
allowVolumeExpansion: true
```

Três campos merecem atenção:

- **`provisioner`**: o driver CSI. Os provisionadores antigos embutidos no Kubernetes, como `kubernetes.io/aws-ebs`, foram removidos; hoje tudo passa por CSI.
- **`reclaimPolicy`**: o que acontece com o disco quando o PVC é apagado. `Delete` apaga o disco junto; `Retain` mantém o disco para recuperação manual. Para dados importantes, `Retain` evita perdas por um `kubectl delete` descuidado.
- **`volumeBindingMode: WaitForFirstConsumer`**: o disco só é criado quando um Pod usa o PVC. Isso garante que o disco nasça na mesma zona onde o Pod foi agendado; com `Immediate`, o disco pode nascer na zona A e o Pod ir para a zona B, sem conseguir montar.

## Modos de acesso

| Modo | Sigla | Significado | Exemplos |
|---|---|---|---|
| `ReadWriteOnce` | RWO | leitura e escrita por um nó por vez | EBS, Persistent Disk, Azure Disk |
| `ReadOnlyMany` | ROX | só leitura, vários nós | conteúdo estático compartilhado |
| `ReadWriteMany` | RWX | leitura e escrita por vários nós | NFS, EFS, CephFS, Azure Files |
| `ReadWriteOncePod` | RWOP | leitura e escrita por um único Pod | quando nem dois Pods do mesmo nó podem dividir |

RWO é por **nó**, não por Pod: dois Pods no mesmo nó podem montar o mesmo volume RWO. Para garantir exclusividade de verdade, existe o RWOP.

## Na prática: provisionamento dinâmico no kind

O kind já vem com uma StorageClass padrão, que cria diretórios locais no nó:

```console
$ kubectl get sc
NAME                 PROVISIONER             RECLAIMPOLICY   VOLUMEBINDINGMODE
standard (default)   rancher.io/local-path   Delete          WaitForFirstConsumer
```

Crie um PVC sem nenhum Pod usando:

```console
$ kubectl apply -f pvc.yaml
$ kubectl get pvc pvc-dados
NAME        STATUS    VOLUME   CAPACITY   ACCESS MODES   STORAGECLASS
pvc-dados   Pending                                      standard

$ kubectl describe pvc pvc-dados | grep WaitForFirstConsumer
Normal  WaitForFirstConsumer  persistentvolume-controller  waiting for first consumer to be created before binding
```

`Pending` aqui não é erro: a StorageClass espera o primeiro Pod. Crie um Pod que use o PVC (o exemplo de "Usando no Pod" acima, com `claimName: pvc-dados`) e o volume é provisionado:

```console
$ kubectl get pvc pvc-dados
NAME        STATUS   VOLUME                                     CAPACITY   ACCESS MODES
pvc-dados   Bound    pvc-ff932c94-cfa1-4e65-b1d9-62a75af96dc7   1Gi        RWO
```

O PV foi criado com um nome gerado e vinculado ao PVC. No `pvc.yaml` do laboratório, retire a linha `storageClassName: gp3` para usar a classe padrão do kind e peça `1Gi`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| PVC `Pending` com `WaitForFirstConsumer` | comportamento esperado; nenhum Pod usa o PVC | crie o Pod |
| PVC `Pending` com "no persistent volumes available" | StorageClass inexistente ou sem padrão definido | `kubectl get sc` |
| Pod preso em `ContainerCreating` com `Multi-Attach error` | volume RWO ainda anexado a outro nó | `kubectl get volumeattachments` |
| disco sumiu ao apagar o PVC | `reclaimPolicy: Delete` | use `Retain` para dados importantes |
| disco em uma zona, Pod em outra | StorageClass com `Immediate` | troque para `WaitForFirstConsumer` |
| volume cheio | PVC pequeno demais | com `allowVolumeExpansion`, aumente `resources.requests.storage` |

## Teste seu entendimento

<details>
<summary>Dois Pods de um Deployment, em nós diferentes, precisam escrever no mesmo volume. Qual modo de acesso?</summary>
<p><code>ReadWriteMany</code>, com um storage que suporte isso (NFS, EFS, CephFS). Um disco de bloco como o EBS é RWO e só monta num nó por vez.</p>
</details>

<details>
<summary>O PVC está <code>Pending</code> logo depois de criado. É erro?</summary>
<p>Não necessariamente. Com <code>WaitForFirstConsumer</code>, o volume só é criado quando um Pod usa o PVC, para nascer na mesma zona do Pod. Confira os eventos com <code>kubectl describe pvc</code>.</p>
</details>

<details>
<summary>Qual a diferença entre <code>reclaimPolicy: Delete</code> e <code>Retain</code>?</summary>
<p>Com <code>Delete</code>, apagar o PVC apaga o PV e o disco real. Com <code>Retain</code>, o disco e o PV continuam existindo e precisam ser recuperados ou apagados à mão.</p>
</details>
