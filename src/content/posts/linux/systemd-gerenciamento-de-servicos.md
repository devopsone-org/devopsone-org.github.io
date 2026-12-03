---
title: "systemd: gerenciando serviços no Linux"
description: "Como criar, habilitar e depurar serviços com systemd, o init system padrão das distros modernas."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [linux/permissoes-usuarios-e-grupos]
related: [kubernetes/probes-e-resource-limits, linux/selinux-apparmor-e-hardening]
fontes:
  - { titulo: "ArchWiki: systemd", url: "https://wiki.archlinux.org/title/Systemd" }
  - { titulo: "ArchWiki: systemd/Timers", url: "https://wiki.archlinux.org/title/Systemd/Timers" }
  - { titulo: "DigitalOcean: Understanding Systemd Units and Unit Files", url: "https://www.digitalocean.com/community/tutorials/understanding-systemd-units-and-unit-files" }
---

![Terminal animado depurando um serviço: systemctl status mostra a minha-api como failed; journalctl revela o erro real, um módulo não encontrado; depois de corrigir o caminho, restart e is-active respondem active](./img/systemd-falha.gif)

## Em 30 segundos

- O **systemd** é o processo 1 da maioria das distros: sobe os serviços no boot, na ordem certa, e reinicia os que caem.
- Um serviço é um arquivo `.service` com três seções: quando subir (`[Unit]`), como rodar (`[Service]`) e em que alvo de boot entrar (`[Install]`).
- Para depurar: `systemctl status` diz **o que** aconteceu, `journalctl -u` diz **por quê**.

## O que é o systemd

O **systemd** é o sistema de inicialização usado por Ubuntu, Debian, RHEL, Fedora e quase todas as distros atuais. Ele gerencia o boot, serviços, sockets, timers, pontos de montagem e as dependências entre eles. Tudo isso são **units**, cada uma num arquivo de texto.

| Onde | O que fica lá |
|---|---|
| `/usr/lib/systemd/system/` | units instaladas pelos pacotes; não edite |
| `/etc/systemd/system/` | units suas e overrides; têm precedência |
| `/run/systemd/` | units transitórias, criadas em tempo de execução |

## Criando um serviço

```ini
# /etc/systemd/system/minha-api.service
[Unit]
Description=API de pedidos
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=60
StartLimitBurst=3

[Service]
Type=simple
User=appuser
WorkingDirectory=/opt/minha-api
ExecStart=/usr/bin/node /opt/minha-api/server.js
Restart=on-failure
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload            # relê os arquivos de unit
sudo systemctl enable --now minha-api   # sobe agora e a cada boot
sudo systemctl status minha-api
```

Alguns detalhes que fazem diferença:

- `After=` só define **ordem**. Quem cria a dependência é `Wants=` (fraca) ou `Requires=` (forte). E `network.target` não garante rede configurada; para isso existe `network-online.target`.
- `Restart=on-failure` reinicia quando o processo sai com erro. Com `StartLimitBurst=3` em 60 s, o systemd desiste depois da terceira tentativa, em vez de reiniciar para sempre um serviço que nunca vai subir.
- `User=` tira o serviço do root. Sem essa linha, ele roda como root.

## Comandos do dia a dia

```bash
systemctl restart minha-api
systemctl reload minha-api            # se o serviço suporta recarregar config
systemctl cat minha-api               # mostra a unit efetiva, com overrides
systemctl edit minha-api              # cria um override sem tocar no original
journalctl -u minha-api -f            # logs em tempo real
journalctl -u minha-api --since "1 hour ago" -p err
journalctl -b -p err                  # erros desde o último boot
systemctl list-units --failed         # o que está quebrado
systemd-analyze blame                 # o que deixou o boot lento
```

O `systemctl edit` merece atenção: ele cria um *drop-in* em `/etc/systemd/system/minha-api.service.d/override.conf`. O arquivo original, do pacote, continua intacto, e uma atualização não apaga a sua mudança.

## Na prática: um serviço que não sobe

Dá para ver o ciclo de falha sem criar arquivo nem usar root, com uma **unit transitória** do usuário. O `systemd-run` cria a unit na hora, com as mesmas propriedades que estariam no `.service`:

```console
$ systemd-run --user --unit=demo-api \
    -p Restart=on-failure -p RestartSec=1 \
    -p StartLimitIntervalSec=60 -p StartLimitBurst=3 \
    sh -c 'echo "Error: Cannot find module /opt/minha-api/server.js" >&2; exit 1'
Running as unit: demo-api.service

$ systemctl --user status demo-api
× demo-api.service - /usr/bin/sh -c "echo \"Error: Cannot find module ..."
     Loaded: loaded (/run/user/1000/systemd/transient/demo-api.service; transient)
  Transient: yes
     Active: failed (Result: exit-code) since ...
```

O status diz que falhou, mas não diz por quê. O motivo está no journal:

```console
$ journalctl --user -u demo-api -o cat | tail -4
demo-api.service: Scheduled restart job, restart counter is at 3.
demo-api.service: Start request repeated too quickly.
demo-api.service: Failed with result 'exit-code'.
Failed to start demo-api.service - ...

$ journalctl --user -u demo-api -o cat | grep -m1 '^Error'
Error: Cannot find module /opt/minha-api/server.js
```

Três reinícios em poucos segundos, e o systemd desistiu (`Start request repeated too quickly`). Sem o limite, o serviço ficaria em `activating (auto-restart)` indefinidamente, enchendo o log. O erro real, o que o processo escreveu no stderr, também foi para o journal: o systemd captura stdout e stderr de todo serviço.

Depois de corrigir o problema, o contador de falhas precisa ser zerado antes de subir de novo:

```console
$ systemctl --user reset-failed demo-api
```

Numa unit de verdade, o caminho seria editar o `ExecStart`, rodar `daemon-reload` e `restart`.

## Timers no lugar de cron

```ini
# /etc/systemd/system/backup.timer
[Unit]
Description=Executa backup diário

[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true
RandomizedDelaySec=10min

[Install]
WantedBy=timers.target
```

O timer dispara a unit de mesmo nome (`backup.service`). Comparado ao cron:

- `Persistent=true` executa o job atrasado se a máquina estava desligada no horário.
- O log de cada execução vai para o journal, com código de saída: `journalctl -u backup`.
- `RandomizedDelaySec` espalha o horário, para que cem servidores não façam backup no mesmo segundo.

Para conferir uma expressão de calendário antes de usar:

```console
$ systemd-analyze calendar '*-*-* 03:00:00'
Normalized form: *-*-* 03:00:00
    Next elapse: Wed 2026-12-02 03:00:00 -03
```

E `systemctl list-timers` mostra quando cada timer roda da próxima vez.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| mudou a unit e nada mudou | faltou `daemon-reload` | `systemctl status` avisa: "unit file changed on disk" |
| `Start request repeated too quickly` | o serviço cai logo ao subir e estourou o limite | `journalctl -u nome` mostra o erro; depois `reset-failed` |
| `status=203/EXEC` | caminho do `ExecStart` errado ou sem permissão de execução | `ls -l` no binário; o caminho precisa ser absoluto |
| `status=217/USER` | o usuário de `User=` não existe | `id appuser` |
| serviço "ativo", mas a porta ainda não responde | `Type=simple` considera pronto assim que o processo inicia | `Type=notify`, se a aplicação suporta, ou um health check |
| sobe no `start`, mas não depois do reboot | faltou `enable` | `systemctl is-enabled nome` |
| atualização do pacote desfez a configuração | editou o arquivo em `/usr/lib/systemd/system/` | use `systemctl edit` |

## Teste seu entendimento

<details>
<summary>Qual a diferença entre <code>systemctl enable</code> e <code>systemctl start</code>?</summary>
<p>O <code>start</code> sobe o serviço agora. O <code>enable</code> cria o link para que ele suba nos próximos boots, sem subir agora. O <code>enable --now</code> faz as duas coisas.</p>
</details>

<details>
<summary><code>After=postgresql.service</code> garante que o banco esteja rodando antes da aplicação?</summary>
<p>Não. <code>After=</code> só define a ordem caso as duas units sejam iniciadas juntas. Para que o banco seja puxado junto, é preciso <code>Wants=</code> ou <code>Requires=</code>. E nem isso garante que o banco já aceite conexões, por isso a aplicação ainda precisa tolerar a espera.</p>
</details>

<details>
<summary>Por que usar <code>systemctl edit</code> em vez de editar o arquivo do pacote?</summary>
<p>O arquivo em <code>/usr/lib/systemd/system/</code> é sobrescrito quando o pacote é atualizado. O override criado pelo <code>systemctl edit</code> fica em <code>/etc/systemd/system/</code>, sobrevive às atualizações e deixa claro o que foi mudado localmente.</p>
</details>
