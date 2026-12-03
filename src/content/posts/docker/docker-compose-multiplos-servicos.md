---
title: "Docker Compose: orquestrando múltiplos serviços"
description: "Como declarar aplicação, banco e dependências num único arquivo para ambientes locais e de teste."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [docker/dockerfile-multi-stage-build, docker/redes-e-volumes-no-docker]
related: [kubernetes/introducao-a-pods, kubernetes/probes-e-resource-limits]
fontes:
  - { titulo: "Docker Docs: How Compose works", url: "https://docs.docker.com/compose/intro/compose-application-model/" }
  - { titulo: "Docker Docs: Control startup order", url: "https://docs.docker.com/compose/how-tos/startup-order/" }
  - { titulo: "Docker Docs: Merge Compose files", url: "https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/" }
---

![Terminal animado: com depends_on em service_started, o app sobe antes do Postgres e falha com Connection refused; com service_healthy, o Compose espera o banco ficar Healthy e o app conecta](./img/compose-healthcheck.gif)

## Em 30 segundos

- O **Compose** descreve vários containers, suas redes e volumes num arquivo só, e sobe tudo com `docker compose up`.
- Cada serviço vira um nome de DNS na rede do projeto: o app acha o banco em `db:5432`, sem IP fixo.
- `depends_on` sozinho só garante a **ordem de start**. Para esperar o banco aceitar conexões, combine `healthcheck` com `condition: service_healthy`.

## Um compose básico

```yaml
# compose.yml
services:
  app:
    build: .
    ports:
      - "3000:3000"
    environment:
      DATABASE_URL: postgres://app:segredo-local@db:5432/appdb
    depends_on:
      db:
        condition: service_healthy

  db:
    image: postgres:16
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: segredo-local
      POSTGRES_DB: appdb
    volumes:
      - db-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U app -d appdb"]
      interval: 5s
      timeout: 3s
      retries: 10

volumes:
  db-data:
```

O Compose cria sozinho uma rede `<projeto>_default` e coloca todos os serviços nela, então o bloco `networks` só é necessário quando você quer separar serviços em redes diferentes. O nome de arquivo preferido hoje é `compose.yml`; `docker-compose.yml` continua funcionando.

| Comando | O que faz |
|---|---|
| `docker compose up -d` | cria rede, volumes e containers, em segundo plano |
| `docker compose up -d --wait` | o mesmo, e só retorna quando os serviços estão healthy |
| `docker compose ps` | estado de cada serviço, incluindo o do healthcheck |
| `docker compose logs -f app` | acompanha o log de um serviço |
| `docker compose exec db psql -U app` | roda um comando num container que já está de pé |
| `docker compose down` | remove containers e rede; **mantém** os volumes |
| `docker compose down -v` | remove também os volumes nomeados |

## Na prática: a corrida entre app e banco

O laboratório usa o próprio `postgres:15-alpine` como "aplicação": o serviço `app` só roda um `psql` contra o `db` e sai. Primeiro com a condição fraca:

```yaml
  app:
    image: postgres:15-alpine
    command: ["psql", "-h", "db", "-U", "app", "-d", "appdb", "-c", "select 'conectado ao banco' as status"]
    depends_on:
      db:
        condition: service_started
```

```console
$ docker compose up --abort-on-container-exit --exit-code-from app
 Container lab-db-1 Started
 Container lab-app-1 Started
app-1  | psql: error: connection to server at "db" (172.28.0.2), port 5432 failed: Connection refused
app-1  |    Is the server running on that host and accepting TCP/IP connections?
db-1   | creating configuration files ... ok
app-1 exited with code 2
```

O container do banco já tinha iniciado, mas o Postgres ainda estava criando os arquivos do cluster. O nome `db` resolveu (a rede funcionou); a porta é que ainda não estava aberta. Trocando para `condition: service_healthy`:

```console
$ docker compose up --abort-on-container-exit --exit-code-from app
 Container lab-db-1 Started
 Container lab-db-1 Waiting
db-1  | ... LOG:  database system is ready to accept connections
 Container lab-db-1 Healthy
 Container lab-app-1 Started
app-1  |        status
app-1  | --------------------
app-1  |  conectado ao banco
app-1 exited with code 0
```

O Compose segurou o `app` até o `pg_isready` passar. Agora os volumes. Uma tabela criada, `down` e `up` de novo:

```console
$ docker compose exec -T db psql -U app -d appdb -c "create table pedidos(id int); insert into pedidos values (1),(2),(3);"
$ docker compose down
$ docker compose up -d --wait db
$ docker compose exec -T db psql -U app -d appdb -tAc "select count(*) from pedidos"
3
$ docker compose down -v
 Volume lab_db-data Removed
$ docker compose up -d --wait db
$ docker compose exec -T db psql -U app -d appdb -tAc "select count(*) from pedidos"
ERROR:  relation "pedidos" does not exist
```

`down` preservou os dados; `down -v` apagou o volume, e o banco voltou vazio.

## Overrides por ambiente

```bash
docker compose -f compose.yml -f compose.dev.yml up
```

```yaml
# compose.dev.yml
services:
  app:
    build:
      target: build
    volumes:
      - .:/app
    command: npm run dev
```

O arquivo base fica próximo de produção, e o override acrescenta só o que é de desenvolvimento (bind mount do código, hot reload). Se existir um `compose.override.yml` na pasta, o Compose o aplica automaticamente, sem precisar do `-f`.

O Compose é ótimo para ambiente local e testes de integração no CI. Em produção com várias máquinas, o papel de orquestrar passa para o Kubernetes, onde a ideia de esperar a dependência ficar pronta vira [[probes-e-resource-limits|readiness probe]].

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Connection refused` ao subir tudo junto | `depends_on` sem `service_healthy` | `docker compose ps` e o estado do healthcheck |
| serviço preso em `Waiting` e depois `unhealthy` | healthcheck errado (usuário, porta) ou serviço realmente com problema | `docker inspect --format '{{json .State.Health}}' <container>` |
| app tenta `localhost:5432` e falha | dentro do container, `localhost` é ele mesmo | use o nome do serviço (`db`) |
| banco "perdeu" os dados | alguém rodou `down -v`, ou o volume não foi declarado | `docker volume ls` |
| `port is already allocated` | outra coisa no host usa a porta publicada | `ss -ltnp` no host; troque o lado esquerdo de `ports` |

## Teste seu entendimento

<details>
<summary>Com <code>depends_on: [db]</code>, sem condição, o Compose espera o Postgres aceitar conexões?</summary>
<p>Não. Ele só garante que o container do banco foi iniciado antes. Para esperar o serviço ficar pronto, é preciso um <code>healthcheck</code> no banco e <code>condition: service_healthy</code> no app.</p>
</details>

<details>
<summary>Por que o app acha o banco pelo nome <code>db</code>?</summary>
<p>Porque o Compose coloca os serviços numa rede do projeto com DNS interno. Cada nome de serviço vira um nome resolvível pelos outros containers dessa rede.</p>
</details>

<details>
<summary>Qual a diferença entre <code>docker compose down</code> e <code>docker compose down -v</code>?</summary>
<p>Os dois removem containers e rede. Só o <code>-v</code> remove os volumes nomeados, e com eles os dados do banco.</p>
</details>
