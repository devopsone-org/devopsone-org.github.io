---
title: "Dockerfile: multi-stage build e boas práticas"
description: "Como reduzir o tamanho e a superfície de ataque de imagens Docker usando builds em múltiplos estágios."
date: 2026-09-27
updatedDate: 2026-12-02
related: [docker/redes-e-volumes-no-docker, cloud/doze-fatores-12-factor-app, kubernetes/arquitetura-do-cluster]
fontes:
  - { titulo: "Docker Docs: Multi-stage builds", url: "https://docs.docker.com/build/building/multi-stage/" }
  - { titulo: "Docker Docs: Building best practices", url: "https://docs.docker.com/build/building/best-practices/" }
  - { titulo: "iximiuz Labs: Docker multi-stage builds", url: "https://labs.iximiuz.com/tutorials/docker-multi-stage-builds" }
---

![Comparação animada entre uma imagem Docker de estágio único e uma multi-stage do mesmo servidor Go: 477 MB contra 13,5 MB, compilador incluído contra deixado no build, shell disponível contra inexistente, root contra nonroot; o estágio único só vence no debug](./img/multistage-vs-unico.gif)

## Em 30 segundos

- Num **multi-stage build**, um estágio compila e outro só recebe o resultado. Compilador, código-fonte e dependências de build ficam para trás.
- No laboratório deste post, o mesmo servidor Go caiu de **477 MB para 13,5 MB**, sem shell e rodando como usuário comum.
- A ordem das instruções decide o cache: copie primeiro o que muda pouco (dependências) e por último o que muda sempre (código).

## O problema da imagem única

Um Dockerfile ingênuo instala compiladores, dependências de build e o código-fonte na mesma imagem que vai para produção. O resultado são imagens grandes, lentas para baixar em cada nó e cheias de ferramentas que um atacante adoraria encontrar.

```dockerfile
# tudo em uma imagem só
FROM node:22
WORKDIR /app
COPY . .
RUN npm ci && npm run build
CMD ["node", "dist/server.js"]
```

## Multi-stage build

```dockerfile
# Estágio 1: build
FROM node:22 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

# Estágio 2: runtime
FROM node:22-slim
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

O `FROM ... AS build` dá nome ao estágio, e o `COPY --from=build` copia só os arquivos escolhidos para a imagem final. A imagem final não contém código-fonte, devDependencies nem ferramentas de build. O `npm prune --omit=dev` remove as dependências de desenvolvimento antes da cópia.

## Escolhendo a imagem final

| Base | Tamanho aproximado | Tem shell | Quando usar |
|---|---|---|---|
| `node:22`, `python:3.13` | centenas de MB | sim | estágio de build |
| `-slim` | 50 a 200 MB | sim | runtime de linguagens interpretadas |
| `-alpine` | 5 a 50 MB | sim | quando as dependências nativas funcionam com musl |
| `distroless` | 2 a 50 MB | não | runtime sem nada além da aplicação |
| `scratch` | 0 | não | binário estático (Go, Rust) |

Imagens sem shell dão mais trabalho na hora de investigar um problema, mas o `kubectl debug` resolve isso anexando um container temporário com ferramentas ao Pod.

## Boas práticas adicionais

- **Ordene as instruções para aproveitar o cache**: copie `package.json` antes do resto do código. Assim o `npm ci` só roda de novo quando as dependências mudam.
- **Rode como usuário não-root** (`USER node` ou as imagens `:nonroot` do distroless). Por padrão, containers rodam como root, o que amplia o estrago de uma fuga de container.
- **Fixe as versões** das imagens base (`node:22.11-slim`, e no pipeline até o digest `@sha256:...`), para que o mesmo Dockerfile gere a mesma imagem amanhã.
- **Use `.dockerignore`** para não mandar `node_modules`, `.git` e arquivos de segredo para o contexto de build.

```
# .dockerignore
node_modules
.git
.env
*.log
```

Cada `RUN`, `COPY` e `ADD` cria uma camada nova. Juntar comandos relacionados com `&&` num único `RUN` reduz camadas e tamanho, mas atrapalha o cache. E um arquivo apagado num `RUN` posterior continua ocupando espaço na camada anterior: segredos copiados para a imagem e depois apagados continuam lá. Para segredos no build, use `RUN --mount=type=secret`.

## Na prática: o mesmo servidor, duas imagens

Um servidor HTTP mínimo em Go:

```go
// main.go
package main

import (
	"fmt"
	"net/http"
)

func main() {
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintln(w, "ok")
	})
	http.ListenAndServe(":8080", nil)
}
```

```
// go.mod
module exemplo.com/app

go 1.23
```

Primeiro, o Dockerfile de estágio único (`Dockerfile.unico`):

```dockerfile
FROM golang:1.23-alpine
WORKDIR /src
COPY . .
RUN go build -o /app .
EXPOSE 8080
CMD ["/app"]
```

Depois, o multi-stage (`Dockerfile`):

```dockerfile
# Estágio 1: build
FROM golang:1.23-alpine AS build
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -ldflags="-s -w" -o /app .

# Estágio 2: runtime
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /app /app
EXPOSE 8080
ENTRYPOINT ["/app"]
```

Construa os dois e compare:

```console
$ docker build -f Dockerfile.unico -t app:unico .
$ docker build -t app:multi .
$ docker images app --format 'table {{.Repository}}:{{.Tag}}\t{{.Size}}'
REPOSITORY:TAG   SIZE
app:multi        13.5MB
app:unico        477MB
```

A diferença não está só no tamanho:

```console
$ docker run --rm app:unico sh -c 'id -u; which go'
0
/usr/local/go/bin/go

$ docker run --rm --entrypoint sh app:multi -c 'echo oi'
docker: Error response from daemon: ... exec: "sh": executable file not found in $PATH
```

A imagem única roda como root e leva o compilador Go junto. A multi-stage não tem nem shell. O `CGO_ENABLED=0` gera um binário estático, que é o que permite usar uma base sem bibliotecas do sistema; o `-ldflags="-s -w"` remove os símbolos de debug.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `exec format error` ou `no such file or directory` ao iniciar | binário dinâmico numa base sem libc (distroless static, scratch) | compile com `CGO_ENABLED=0`; `file app` mostra se é estático |
| todo build reinstala as dependências | `COPY . .` antes da instalação | reordene as instruções |
| imagem continua grande | copiou o diretório inteiro do estágio de build | `docker history` mostra o peso de cada camada |
| permissão negada ao gravar arquivo | `USER` não-root sem permissão no diretório | `COPY --chown=` ou ajuste o diretório no build |
| imagem de amanhã diferente da de hoje | tag da base sem versão fixa | fixe versão e digest |

## Teste seu entendimento

<details>
<summary>Num multi-stage build, o que acontece com as camadas do estágio de build?</summary>
<p>Elas não fazem parte da imagem final. Só o que foi copiado com <code>COPY --from</code> entra no último estágio.</p>
</details>

<details>
<summary>Um <code>RUN rm .env</code> no fim do Dockerfile remove o segredo da imagem?</summary>
<p>Não. O arquivo continua na camada em que foi copiado, e qualquer pessoa com a imagem consegue extraí-lo. Use <code>.dockerignore</code> e <code>RUN --mount=type=secret</code>.</p>
</details>

<details>
<summary>Por que copiar o <code>package.json</code> antes do resto do código acelera o build?</summary>
<p>O Docker reaproveita o cache de uma instrução enquanto os arquivos que ela usa não mudam. Com o <code>package.json</code> separado, o <code>npm ci</code> só roda de novo quando as dependências mudam, e não a cada linha de código alterada.</p>
</details>
