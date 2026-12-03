---
title: "Redes e volumes no Docker"
description: "Como containers se comunicam entre si e como persistir dados além do ciclo de vida do container."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [docker/dockerfile-multi-stage-build]
related: [kubernetes/volumes-persistentes, kubernetes/services-e-tipos, docker/docker-compose-multiplos-servicos]
fontes:
  - { titulo: "Docker Docs: Networking overview", url: "https://docs.docker.com/engine/network/" }
  - { titulo: "Docker Docs: Volumes", url: "https://docs.docker.com/engine/storage/volumes/" }
  - { titulo: "Docker Docs: Bridge network driver", url: "https://docs.docker.com/engine/network/drivers/bridge/" }
---

![Diagrama animado: o navegador acessa localhost:8080, publicado pelo container web; dentro da rede app-net, a web chama a api pelo nome e a api chama o db, que grava num volume pgdata](./img/docker-rede-volume.gif)

## Em 30 segundos

- Numa rede **bridge customizada**, containers se encontram pelo **nome**, via DNS do Docker. Na bridge padrão, não.
- Só publique (`-p`) a porta de quem precisa ser acessado de fora. O banco não precisa.
- **Volumes** guardam dados fora do ciclo de vida do container. Apagar o container não apaga o volume.

## Tipos de rede

```bash
docker network ls
docker network create app-net
docker run -d --name db --network app-net postgres:16
docker run -d --name app --network app-net -e DATABASE_HOST=db minha-app
```

| Driver | O que faz | Quando usar |
|---|---|---|
| **bridge** | rede virtual isolada dentro do host, com NAT para fora | o padrão para containers num único host |
| **host** | o container usa a pilha de rede do host, sem isolamento | desempenho máximo de rede; perde o isolamento de portas |
| **none** | só a interface de loopback | tarefas que não devem ter rede |
| **overlay** | conecta containers em hosts diferentes | Docker Swarm |
| **macvlan** | o container ganha um MAC e um IP da rede física | integrar com equipamentos que esperam um IP "real" |

## Por que criar uma rede, e não usar a padrão

Em uma rede `bridge` **customizada**, o Docker roda um servidor DNS embutido (em `127.0.0.11` dentro do container) que resolve o nome de cada container da mesma rede. Na rede `bridge` padrão, isso não existe: seria preciso usar IPs, que mudam a cada recriação, ou o `--link`, que é obsoleto.

Redes customizadas também isolam: containers em redes diferentes não se enxergam. Um padrão comum é ter uma rede `frontend` (proxy e aplicação) e uma `backend` (aplicação e banco), com a aplicação nas duas e o banco só na segunda.

## Publicar porta não é o mesmo que expor

- `EXPOSE 80` no Dockerfile é só documentação: não abre nada.
- `-p 8080:80` publica a porta 80 do container na porta 8080 de **todas** as interfaces do host.
- `-p 127.0.0.1:8080:80` publica só no localhost do host.

Containers da mesma rede conversam nas portas internas sem `-p` nenhum. Publicar a porta do banco "para facilitar" deixa o banco acessível para qualquer máquina que alcance o host. E o Docker escreve as próprias regras de iptables: uma porta publicada pode passar por cima de regras do `ufw`.

## Persistência: volumes, bind mounts e tmpfs

```bash
# Volume nomeado: gerenciado pelo Docker
docker volume create dados-app
docker run -v dados-app:/data minha-app

# Bind mount: um caminho específico do host
docker run -v "$PWD/src:/app/src" minha-app

# tmpfs: só na memória, some com o container
docker run --tmpfs /app/cache minha-app
```

| | Volume | Bind mount | tmpfs |
|---|---|---|---|
| Fica em | `/var/lib/docker/volumes/` | qualquer caminho do host | RAM |
| Gerenciado por | Docker | você | Docker |
| Sobrevive ao container | sim | sim | não |
| Uso típico | dados de banco, uploads | código-fonte em desenvolvimento | cache, arquivos temporários sensíveis |

## Na prática: DNS e volume

Com a rede customizada, o nome resolve:

```console
$ docker network create app-net
$ docker run -d --rm --name db1 --network app-net busybox:1.36 sleep 120
$ docker run --rm --network app-net busybox:1.36 ping -c1 db1
PING db1 (172.27.0.2): 56 data bytes
64 bytes from 172.27.0.2: seq=0 ttl=64 time=0.210 ms
```

Na bridge padrão, não:

```console
$ docker run -d --rm --name db2 busybox:1.36 sleep 120
$ docker run --rm busybox:1.36 ping -c1 db2
ping: bad address 'db2'
```

E o volume sobrevive ao container que o criou:

```console
$ docker volume create dados-app
$ docker run --rm -v dados-app:/data busybox:1.36 sh -c 'echo "gravado em $(date +%F)" > /data/teste.txt'
$ docker run --rm -v dados-app:/data busybox:1.36 cat /data/teste.txt
gravado em 2026-12-02

$ docker volume inspect dados-app --format '{{.Mountpoint}}'
/var/lib/docker/volumes/dados-app/_data
```

O primeiro container gravou e foi removido (`--rm`); o segundo, novo, leu o mesmo arquivo. Para limpar: `docker rm -f db1 db2; docker network rm app-net; docker volume rm dados-app`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `bad address` ou `could not translate host name` | containers em redes diferentes ou na bridge padrão | `docker network inspect app-net` |
| aplicação conecta em `localhost:5432` e falha | dentro do container, `localhost` é o próprio container | use o nome do serviço: `db:5432` |
| banco acessível de fora sem querer | `-p 5432:5432` publicado em todas as interfaces | `ss -tlnp` no host; remova o `-p` ou use `127.0.0.1:` |
| dados sumiram depois de recriar o container | dados gravados no filesystem do container, sem volume | `docker inspect` e veja `Mounts` |
| permissão negada no bind mount | UID do container diferente do dono dos arquivos no host | `ls -ln` no host e `id` no container |
| `docker volume prune` apagou o que não devia | volume sem container associado no momento | confira `docker volume ls` antes |

## Teste seu entendimento

<details>
<summary>Dois containers estão na rede bridge padrão. Por que um não alcança o outro pelo nome?</summary>
<p>O DNS embutido do Docker só funciona em redes customizadas. Crie uma rede com <code>docker network create</code> e conecte os dois a ela.</p>
</details>

<details>
<summary>A aplicação precisa do banco na porta 5432. É preciso publicar essa porta com <code>-p</code>?</summary>
<p>Não. Containers da mesma rede se falam diretamente nas portas internas. O <code>-p</code> só é necessário para acessar o banco a partir do host ou de fora dele.</p>
</details>

<details>
<summary>Qual a diferença prática entre um volume nomeado e um bind mount?</summary>
<p>O volume nomeado é gerenciado pelo Docker, num diretório dele, e é o indicado para dados. O bind mount aponta para um caminho escolhido no host, ideal para montar o código-fonte em desenvolvimento, mas dependente da estrutura de diretórios daquela máquina.</p>
</details>
