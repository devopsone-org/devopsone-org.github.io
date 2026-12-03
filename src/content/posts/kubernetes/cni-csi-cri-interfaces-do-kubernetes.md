---
title: "CNI, CSI e CRI: as interfaces padronizadas do Kubernetes"
description: "Por que o Kubernetes não depende de um runtime, plugin de rede ou storage específico."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [kubernetes/arquitetura-do-cluster]
related: [kubernetes/volumes-persistentes, kubernetes/networkpolicy-securitycontext-e-pod-security]
fontes:
  - { titulo: "CNI: Container Network Interface Specification", url: "https://www.cni.dev/docs/spec/" }
  - { titulo: "Kubernetes Blog: Container Storage Interface (CSI) for Kubernetes GA", url: "https://kubernetes.io/blog/2019/01/15/container-storage-interface-ga/" }
  - { titulo: "Kubernetes Blog: Introducing Container Runtime Interface (CRI)", url: "https://kubernetes.io/blog/2016/12/container-runtime-interface-cri-in-kubernetes/" }
---

![Diagrama animado: o API Server fala com o kubelet, que dentro do nó se liga a três caixas: CRI com containerd, ou CRI-O; CNI com Cilium, ou Calico e Flannel; e CSI com um driver de storage como EBS, Ceph ou NFS](./img/kubelet-interfaces.gif)

## Em 30 segundos

- O Kubernetes não implementa runtime, rede nem storage. Ele define três **interfaces**, e qualquer fornecedor pode implementá-las.
- **CRI** roda os containers, **CNI** dá rede aos Pods e **CSI** conecta os volumes.
- A escolha da implementação decide recursos reais do cluster: nem todo CNI aplica NetworkPolicy, nem todo CSI faz snapshot.

## Por que interfaces padronizadas existem

Nos primeiros anos, o código do Docker, dos plugins de rede e dos drivers de cada nuvem morava dentro do próprio Kubernetes. Cada correção num driver de storage exigia uma versão nova do Kubernetes. As interfaces tiraram esse código de dentro do projeto: o Kubernetes define o contrato, e cada fornecedor entrega o seu plugin no próprio ritmo.

## CRI (Container Runtime Interface)

Padroniza a comunicação entre o kubelet e o runtime, via gRPC. O kubelet pede "crie este Pod", "rode este container", "pare aquele", e o runtime executa.

```
kubelet → CRI (gRPC) → containerd ou CRI-O → runc → container
```

É por isso que o Kubernetes roda imagens OCI sem o Docker Engine. O suporte direto ao Docker (dockershim) foi removido na versão 1.24; as imagens construídas com `docker build` continuam funcionando normalmente, porque seguem o padrão OCI.

## CNI (Container Network Interface)

Padroniza como cada Pod recebe uma interface de rede e um IP. Quando o Pod é criado, o runtime executa o plugin CNI configurado em `/etc/cni/net.d/`, que cria a interface, atribui o IP e configura as rotas.

```
Pod criado → runtime chama o plugin CNI → Pod recebe interface, IP e rota
```

O modelo de rede do Kubernetes exige que todo Pod alcance qualquer outro Pod sem NAT, inclusive entre nós. Cada CNI resolve isso de um jeito:

| CNI | Como roteia entre nós | NetworkPolicy | Destaque |
|---|---|---|---|
| Flannel | overlay VXLAN | não | simples, bom para laboratório |
| Calico | BGP ou overlay | sim | maduro, políticas avançadas |
| Cilium | eBPF, overlay ou nativo | sim, até L7 | substitui o kube-proxy, observabilidade com Hubble |
| CNIs de nuvem (AWS VPC CNI, Azure CNI) | IP da própria VPC no Pod | depende | Pods com IP roteável na rede da nuvem |

## CSI (Container Storage Interface)

Padroniza a integração com sistemas de armazenamento. Um driver CSI tem duas partes: um controller, que cria, apaga e anexa volumes falando com a API do storage, e um plugin em cada nó, chamado pelo kubelet para montar o volume no Pod.

```
PVC criado → StorageClass indica o driver CSI → volume criado → kubelet monta no Pod
```

O driver define o que o cluster consegue fazer com volumes: snapshots, expansão online, clones, criptografia e modos de acesso como `ReadWriteMany`.

## Na prática: as três interfaces num cluster kind

Precisa de [kind](https://kind.sigs.k8s.io/), `kubectl` e Docker. Os nós do kind são containers, então dá para entrar neles com `docker exec`.

**CRI**: qual runtime cada nó usa, e os containers vistos pelo próprio runtime:

```console
$ kubectl get nodes -o custom-columns=NODE:.metadata.name,RUNTIME:.status.nodeInfo.containerRuntimeVersion,PODCIDR:.spec.podCIDR
NODE                RUNTIME              PODCIDR
lab-control-plane   containerd://1.7.1   10.244.0.0/24
lab-worker          containerd://1.7.1   10.244.2.0/24
lab-worker2         containerd://1.7.1   10.244.1.0/24

$ docker exec lab-worker crictl ps
```

O `crictl` é o cliente da CRI: ele mostra os containers sem passar pelo Kubernetes, o que ajuda quando o kubelet está com problema.

**CNI**: o plugin roda como DaemonSet, e a configuração fica no nó:

```console
$ kubectl -n kube-system get ds
NAME         DESIRED   CURRENT   READY
kindnet      3         3         3
kube-proxy   3         3         3

$ docker exec lab-worker ls /etc/cni/net.d/
10-kindnet.conflist
```

Repare na coluna `PODCIDR` acima: cada nó recebeu uma faixa própria, e o CNI distribui os IPs dos Pods dentro dela.

**CSI**: o kind usa um provisionador local que não é CSI, então a lista de drivers vem vazia. Num EKS, ela mostraria `ebs.csi.aws.com`:

```console
$ kubectl get csidrivers
No resources found
```

Para limpar: `kind delete cluster --name lab`.

## Quando dá errado

| Sintoma | Interface | Como confirmar |
|---|---|---|
| nó `NotReady` com "network plugin not ready" | CNI ausente ou com erro | `kubectl describe node`, Pods do CNI no `kube-system` |
| Pods presos em `ContainerCreating` com erro de sandbox | CNI não conseguiu atribuir IP (faixa esgotada) | eventos do Pod, logs do DaemonSet do CNI |
| NetworkPolicy aplicada e nada bloqueado | o CNI não implementa NetworkPolicy | documentação do CNI |
| PVC `Pending` com "waiting for external provisioner" | driver CSI ausente ou sem permissão na nuvem | logs do controller CSI |
| volume não monta depois de trocar o Pod de nó | volume ainda anexado ao nó antigo | `kubectl get volumeattachments` |
| `kubectl` sem resposta do Pod, container rodando | kubelet ou runtime | `crictl ps` e `journalctl -u kubelet` no nó |

## Teste seu entendimento

<details>
<summary>O Kubernetes deixou de suportar o Docker na versão 1.24. Imagens criadas com <code>docker build</code> pararam de funcionar?</summary>
<p>Não. O que saiu foi o dockershim, a ponte entre o kubelet e o Docker Engine. As imagens seguem o padrão OCI e rodam em containerd ou CRI-O normalmente.</p>
</details>

<details>
<summary>Você criou uma NetworkPolicy que nega todo o tráfego e os Pods continuam se falando. O que verificar primeiro?</summary>
<p>Se o CNI do cluster implementa NetworkPolicy. Com Flannel puro, por exemplo, o objeto é aceito pela API, mas ninguém aplica as regras.</p>
</details>

<details>
<summary>Quem chama o plugin CNI e quem chama o driver CSI no nó?</summary>
<p>O plugin CNI é executado pelo runtime de containers durante a criação do sandbox do Pod. O plugin de nó do CSI é chamado pelo kubelet para montar o volume.</p>
</details>
