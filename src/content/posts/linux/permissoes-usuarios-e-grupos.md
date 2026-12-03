---
title: "Permissões, usuários e grupos no Linux"
description: "Como o modelo de permissões do Linux funciona na prática, incluindo casos que fogem do rwx básico."
date: 2026-09-27
updatedDate: 2026-12-02
related: [linux/selinux-apparmor-e-hardening, linux/sistemas-de-arquivos-inodes-e-journaling, linux/systemd-gerenciamento-de-servicos]
fontes:
  - { titulo: "ArchWiki: File permissions and attributes", url: "https://wiki.archlinux.org/title/File_permissions_and_attributes" }
  - { titulo: "Red Hat Blog: Linux permissions, SUID, SGID, and sticky bit", url: "https://www.redhat.com/en/blog/suid-sgid-sticky-bit" }
  - { titulo: "DigitalOcean: An Introduction to Linux Permissions", url: "https://www.digitalocean.com/community/tutorials/an-introduction-to-linux-permissions" }
---

![Animação bit a bit da umask: a permissão padrão de arquivo 666 (rw-rw-rw-) e a umask 022 aparecem em três grupos, dono, grupo e outros; a operação AND NOT tira a escrita do grupo e dos outros, e o resultado é 644 (rw-r--r--)](./img/umask-022.gif)

## Em 30 segundos

- Cada arquivo tem três trincas de bits, para **dono**, **grupo** e **outros**, com leitura (r = 4), escrita (w = 2) e execução (x = 1). O `640` é só a soma de cada trinca.
- A **umask** decide a permissão com que tudo nasce: ela tira bits do padrão (666 para arquivos, 777 para diretórios). Com umask `022`, arquivos nascem `644`.
- Em diretório, `x` significa **entrar**, não executar. Sem ele, o conteúdo fica inacessível mesmo com `r`.

## O modelo básico: rwx

```console
$ ls -l config.yml
-rw-r----- 1 appuser appgroup 1024 Dec  2 10:00 config.yml
```

O primeiro caractere é o tipo (`-` arquivo, `d` diretório, `l` link). Depois vêm as três trincas:

| Trinca | Bits | Octal | Quem |
|---|---|---|---|
| `rw-` | 110 | 6 | dono (`appuser`) |
| `r--` | 100 | 4 | grupo (`appgroup`) |
| `---` | 000 | 0 | todos os outros |

Cada dígito octal é exatamente uma trinca em binário. Por isso `chmod 640` e `chmod u=rw,g=r,o=` dão no mesmo:

```bash
chmod 640 config.yml
chmod u=rw,g=r,o= config.yml      # forma simbólica, mesmo resultado
chown appuser:appgroup config.yml
```

O que cada bit permite depende do tipo:

| Bit | Em arquivo | Em diretório |
|---|---|---|
| `r` | ler o conteúdo | listar os nomes |
| `w` | alterar o conteúdo | criar, renomear e **apagar** arquivos dentro |
| `x` | executar | entrar e acessar o que está dentro |

A linha do `w` em diretório explica um caso que surpreende: dá para apagar um arquivo sem ter permissão nenhuma nele, desde que se tenha `w` no diretório.

## umask: a permissão com que tudo nasce

Programas criam arquivos pedindo `666` e diretórios pedindo `777`. O kernel tira desse pedido os bits ligados na **umask** (um AND com a umask invertida, o AND NOT do GIF).

| umask | Arquivo novo | Diretório novo | Uso típico |
|---|---|---|---|
| `022` | `644` rw-r--r-- | `755` rwxr-xr-x | padrão de muitos servidores |
| `002` | `664` rw-rw-r-- | `775` rwxrwxr-x | usuários com grupo próprio (Ubuntu, Fedora) |
| `027` | `640` rw-r----- | `750` rwxr-x--- | servidores endurecidos: outros sem acesso |
| `077` | `600` rw------- | `700` rwx------ | só o dono, como em `~/.ssh` |

A umask não é subtração decimal. `666 − 027` daria `639`, que nem é uma permissão válida; o AND NOT dá `640`. Para um serviço, a umask é definida na unit do systemd com `UMask=0027`.

## Usuários e grupos

```bash
useradd -m -s /bin/bash -G docker,deploy appuser
usermod -aG sudo appuser
groups appuser
id appuser
```

- `-m` cria o diretório home.
- `-G` adiciona grupos suplementares, além do grupo primário.
- No `usermod`, esquecer o `-a` **substitui** os grupos suplementares em vez de acrescentar.
- A mudança de grupo só vale numa nova sessão. Quem já está logado precisa sair e entrar de novo, ou usar `newgrp`.
- Adicionar alguém ao grupo `docker` equivale a dar root sem senha: quem fala com o socket do Docker consegue montar `/` do host num container.

## Além do rwx: setuid, setgid e sticky bit

Existe um quarto dígito octal, à esquerda dos outros três:

| Bit | Octal | Em arquivo | Em diretório | Aparece como |
|---|---|---|---|---|
| setuid | 4 | executa com o UID do dono | (ignorado) | `s` no lugar do `x` do dono |
| setgid | 2 | executa com o GID do grupo | arquivos criados herdam o grupo do diretório | `s` no `x` do grupo |
| sticky | 1 | (ignorado) | só o dono apaga os próprios arquivos | `t` no `x` dos outros |

```bash
chmod u+s /usr/local/bin/ferramenta   # setuid: cuidado, roda como o dono
chmod g+s /srv/projeto                # setgid: o grupo do diretório é herdado
chmod +t /srv/compartilhado           # sticky: como o /tmp
```

O `setgid` em diretórios compartilhados resolve a colaboração entre usuários de um mesmo grupo sem `chgrp` manual. Já binários com setuid de root são alvo clássico de escalada de privilégio, e auditá-los faz parte do [[selinux-apparmor-e-hardening|hardening]]: `find / -perm -4000 -type f 2>/dev/null`.

## ACLs para casos que o rwx não resolve

Quando é preciso dar acesso a um usuário específico sem mudar dono nem grupo:

```bash
setfacl -m u:outro-usuario:rx /srv/projeto
getfacl /srv/projeto
```

Um `+` no fim das permissões do `ls -l` indica que há ACL. Sem olhar o `getfacl`, a permissão real fica escondida.

## Na prática: umask, setgid e o x do diretório

Num diretório de teste, como usuário comum:

```console
$ umask
0002
$ umask 022
$ touch arquivo; mkdir dir
$ stat -c '%a %A %n' arquivo dir
644 -rw-r--r-- arquivo
755 drwxr-xr-x dir

$ umask 027
$ touch privado; mkdir dir-privado
$ stat -c '%a %A %n' privado dir-privado
640 -rw-r----- privado
750 drwxr-x--- dir-privado
```

A umask padrão desse usuário é `0002`, a das distros que criam um grupo por usuário. Com `022` e `027`, os resultados batem com a tabela acima.

O quarto dígito e a ACL aparecem no `stat` e no `ls`:

```console
$ chmod 750 dir && chmod g+s dir
$ stat -c '%a %A %n' dir
2750 drwxr-s--- dir

$ stat -c '%a %A %n' /tmp
1777 drwxrwxrwt /tmp

$ setfacl -m u:nobody:rx dir
$ getfacl -p dir
# file: dir
# owner: dev
# group: dev
# flags: -s-
user::rwx
user:nobody:r-x
group::r-x
mask::r-x
other::---

$ ls -ld dir | cut -c1-11
drwxr-s---+
```

Por fim, o `x` do diretório. Com `r` e sem `x`, o nome do arquivo aparece, mas ele não pode ser aberto:

```console
$ mkdir trava; touch trava/a; chmod 644 trava
$ ls trava
a
$ cat trava/a
cat: trava/a: Permission denied
```

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Permission denied` num arquivo com `rw` para todos | falta `x` em algum diretório do caminho | `namei -l /caminho/completo/arquivo` |
| usuário apagou arquivo de outro em pasta compartilhada | diretório com `w` para o grupo e sem sticky bit | `ls -ld` e procure o `t` |
| arquivos novos chegam com o grupo errado na pasta do time | falta setgid no diretório | `ls -ld` e procure o `s` no grupo |
| serviço cria arquivos legíveis por todos | umask 022 herdada | `UMask=0027` na unit do systemd |
| adicionado ao grupo e o acesso não funciona | a sessão ainda tem os grupos antigos | `id` na sessão atual |
| `ls -l` mostra permissão negada, mas o acesso funciona | ACL concedendo por fora do rwx | `getfacl` |
| `chmod` funciona e o acesso continua negado | SELinux ou AppArmor por cima das permissões | `ls -Z` e o log de auditoria |

> Erro comum: usar `chmod 777` para "resolver" problema de permissão. Isso libera escrita e execução para qualquer usuário do sistema. Quase sempre o certo é ajustar dono e grupo, usar o setgid no diretório ou uma ACL.

## Teste seu entendimento

<details>
<summary>Com umask <code>027</code>, com que permissão nasce um diretório novo?</summary>
<p><code>750</code>. O padrão de diretório é <code>777</code>; a umask tira escrita do grupo (2) e tudo dos outros (7), sobrando <code>rwxr-x---</code>.</p>
</details>

<details>
<summary>Um arquivo tem <code>-rw-------</code> e pertence a outro usuário. Você consegue apagá-lo?</summary>
<p>Depende do diretório, não do arquivo. Apagar é mudar o diretório: com <code>w</code> e <code>x</code> nele, sim, a menos que o diretório tenha sticky bit, caso em que só o dono do arquivo (ou do diretório) apaga.</p>
</details>

<details>
<summary>Qual a diferença entre <code>chmod 755</code> e <code>chmod 2755</code> num diretório?</summary>
<p>O <code>2</code> liga o setgid. As permissões são as mesmas, mas os arquivos criados dentro passam a herdar o grupo do diretório em vez do grupo primário de quem criou.</p>
</details>
