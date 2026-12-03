---
title: "SELinux, AppArmor e hardening no Linux"
description: "Como camadas de segurança obrigatórias (MAC) complementam as permissões tradicionais de dono/grupo/outros."
date: 2026-09-27
updatedDate: 2026-12-01
prerequisites: [linux/permissoes-usuarios-e-grupos]
related: [kubernetes/networkpolicy-securitycontext-e-pod-security, linux/systemd-gerenciamento-de-servicos]
fontes:
  - { titulo: "Red Hat: O que é SELinux?", url: "https://www.redhat.com/pt-br/topics/linux/what-is-selinux" }
  - { titulo: "Ubuntu Server: AppArmor", url: "https://ubuntu.com/server/docs/how-to/security/apparmor/" }
  - { titulo: "CIS Benchmarks", url: "https://www.cisecurity.org/cis-benchmarks" }
---

![Checklist animado de hardening básico de um servidor Linux sendo marcado item a item: SSH só com chave, sem login direto como root, só os serviços necessários, SELinux ou AppArmor ativos, atualizações de segurança automáticas e capabilities no lugar de root](./img/hardening-checklist.gif)

## Em 30 segundos

- As permissões `rwx` (DAC) são decididas pelo dono do arquivo. **SELinux** e **AppArmor** (MAC) impõem uma política por cima, que nem o root contorna.
- **Capabilities** quebram o poder do root em pedaços, para cada processo receber só o que precisa.
- Hardening é reduzir a superfície de ataque: menos serviços, menos privilégio, menos portas, e tudo isso testado antes de ir para produção.

## DAC x MAC

- **DAC (Discretionary Access Control)**: o modelo tradicional `rwx` e as ACLs. O dono do recurso decide quem tem acesso.
- **MAC (Mandatory Access Control)**: uma política obrigatória pode **negar** acesso mesmo que o DAC permita. `chmod 777` com o SELinux negando resulta em acesso negado. A política obrigatória tem a palavra final.

```
Processo → DAC (rwx/ACL) → Capabilities → MAC (SELinux/AppArmor) → Recurso
```

A ideia é limitar o estrago de um processo comprometido. Se um atacante explora o nginx, o MAC impede que ele leia `/etc/shadow` ou abra uma conexão para fora, mesmo que o processo esteja rodando como root.

## SELinux

Padrão nas famílias RHEL (Rocky, Alma, Fedora, CentOS Stream). Usa **rótulos**: processos e arquivos recebem um contexto de segurança (`user:role:type:level`), e o **type enforcement** define quais tipos de processo podem acessar quais tipos de arquivo.

```console
$ ls -Z /var/www/html/index.html
unconfined_u:object_r:httpd_sys_content_t:s0 /var/www/html/index.html

$ ps -eZ | grep nginx
system_u:system_r:httpd_t:s0   1234 ?   00:00:00 nginx
```

O processo do tipo `httpd_t` pode ler arquivos `httpd_sys_content_t`. Se você criar o site em `/srv/site` e não ajustar o rótulo, o nginx recebe `403` mesmo com `chmod 755`.

Modos:

- **Enforcing**: bloqueia e registra violações.
- **Permissive**: só registra, sem bloquear. Útil para depurar uma política antes de aplicá-la.
- **Disabled**: desativado. Voltar dele exige reetiquetar o sistema todo.

Desabilitar o SELinux para "resolver" um problema quase nunca é o caminho. O certo é ler o log de auditoria e ajustar o contexto ou a política:

```bash
getenforce                                    # modo atual
sudo ausearch -m avc -ts recent               # o que foi negado
sudo semanage fcontext -a -t httpd_sys_content_t '/srv/site(/.*)?'
sudo restorecon -Rv /srv/site                 # aplica o rótulo certo
sudo setsebool -P httpd_can_network_connect on  # libera o nginx a falar com um backend
```

## AppArmor

Padrão no Ubuntu, Debian e SUSE. Usa **perfis por caminho de arquivo** em vez de rótulos: cada perfil lista o que um programa pode ler, escrever e executar. Tem os modos **enforce** (bloqueia) e **complain** (só registra).

```bash
sudo aa-status                          # perfis carregados e modo de cada um
sudo aa-complain /usr/sbin/nginx        # coloca o perfil em modo de aprendizado
sudo aa-enforce /usr/sbin/nginx         # volta a bloquear
sudo journalctl -k | grep DENIED        # o que foi negado
```

SELinux e AppArmor são ambos MAC, com abordagens diferentes: o SELinux é mais granular e mais trabalhoso; o AppArmor é mais simples de ler e escrever. Nenhum dos dois é antivírus. Eles restringem o que processos autorizados podem fazer, não detectam malware.

Os dois também protegem containers. O Docker aplica o perfil AppArmor `docker-default` em todo container, e no Kubernetes o perfil é definido no `securityContext` do Pod.

## Linux Capabilities

Dividem os poderes do root em privilégios menores e específicos, em vez de tudo ou nada:

| Capability | Permite |
|---|---|
| `CAP_NET_BIND_SERVICE` | abrir portas abaixo de 1024 |
| `CAP_NET_RAW` | criar sockets raw (o `ping` precisa) |
| `CAP_NET_ADMIN` | configurar interfaces, rotas e firewall |
| `CAP_SYS_ADMIN` | quase tudo; evite, é praticamente root |
| `CAP_CHOWN` | trocar o dono de arquivos |

Um servidor web pode receber só `CAP_NET_BIND_SERVICE` para escutar na porta 80 e rodar como um usuário comum. No systemd, isso é uma linha na unit:

```ini
[Service]
User=www
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=yes
```

## Hardening: redução de superfície de ataque

```
Padrão → remover excesso → restringir → monitorar → sistema hardened
```

O GIF do topo resume a base. Em mais detalhes:

- **SSH**: só autenticação por chave, sem login direto como root, e limite de usuários permitidos.
- **Serviços**: remova pacotes, serviços e portas que o servidor não usa. O que não está rodando não pode ser explorado.
- **MAC ativo**: SELinux em enforcing ou AppArmor com perfis carregados.
- **Atualizações**: as de segurança automáticas (`unattended-upgrades` ou `dnf-automatic`), com monitoramento de falhas.
- **Kernel**: parâmetros via `sysctl` (por exemplo, `net.ipv4.conf.all.rp_filter=1`), sempre testados antes em homologação.
- **Referência**: os CIS Benchmarks trazem centenas de itens por distribuição, e ferramentas como Lynis e OpenSCAP auditam o servidor contra eles.

Hardening extremo sem teste quebra serviço legítimo. Por isso, a regra é aplicar em homologação, observar e só depois levar para produção, de preferência com Ansible ou outra ferramenta de IaC, para que todos os servidores fiquem iguais.

## Na prática: auditando o seu próprio host

Alguns comandos rápidos, quase todos sem precisar de root.

O AppArmor está ativo? E quais processos estão confinados?

```console
$ aa-enabled
Yes

$ ps -eo label,comm | grep -v '^unconfined'
docker-default (enforce)        postgres
```

Esse `postgres` roda dentro de um container, e o Docker aplicou o perfil `docker-default` sozinho.

O `ping` precisa ser root? Não mais. Em distribuições atuais ele recebe só a capability necessária, em vez do bit setuid:

```console
$ getcap /usr/bin/ping
/usr/bin/ping cap_net_raw=ep

$ ls -l /usr/bin/ping
-rwxr-xr-x 1 root root ... /usr/bin/ping
```

Sem `s` nas permissões: o binário não vira root, só ganha permissão de abrir socket raw.

Quais serviços escutam na rede, e quais deles você realmente precisa?

```bash
sudo ss -tulpn
```

A configuração efetiva do SSH, depois de todos os includes:

```console
$ sudo sshd -T | grep -E '^(permitrootlogin|passwordauthentication|pubkeyauthentication) '
permitrootlogin no
pubkeyauthentication yes
passwordauthentication no
```

E uma auditoria completa, com nota e sugestões:

```bash
sudo apt install lynis      # ou dnf install lynis
sudo lynis audit system
```

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `403` no nginx com permissões `rwx` corretas | rótulo SELinux errado no diretório | `ls -Z`, `ausearch -m avc` |
| aplicação não conecta no banco só em produção | boolean SELinux desligado (`httpd_can_network_connect`) | `getsebool -a \| grep httpd` |
| funciona em complain, falha em enforce | perfil AppArmor incompleto | `journalctl -k \| grep DENIED` |
| sem acesso SSH depois do hardening | `PasswordAuthentication no` sem chave instalada | console do provedor; teste em outra sessão antes de fechar a atual |
| serviço não sobe na porta 80 como usuário comum | falta `CAP_NET_BIND_SERVICE` | `systemctl status` e a unit |

O caso do SSH merece uma regra fixa: ao mudar a configuração, mantenha a sessão atual aberta, valide com `sshd -t` e teste o login numa segunda janela antes de sair.

## Teste seu entendimento

<details>
<summary>O arquivo tem <code>chmod 777</code> e o processo ainda recebe "permission denied". Como isso é possível?</summary>
<p>O MAC (SELinux ou AppArmor) negou o acesso depois que o DAC permitiu. A política obrigatória tem a palavra final; confira o log de auditoria.</p>
</details>

<details>
<summary>Por que <code>setenforce 0</code> não é uma correção?</summary>
<p>Ele desliga a proteção para todos os processos para resolver o problema de um. O certo é achar a negação no log e corrigir o rótulo, o boolean ou a política daquele serviço.</p>
</details>

<details>
<summary>Uma aplicação precisa escutar na porta 443. Qual a alternativa a rodá-la como root?</summary>
<p>Rodar como usuário comum com a capability <code>CAP_NET_BIND_SERVICE</code> (no systemd, <code>AmbientCapabilities</code>), ou escutar numa porta alta atrás de um proxy reverso ou balanceador.</p>
</details>
