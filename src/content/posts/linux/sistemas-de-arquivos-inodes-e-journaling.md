---
title: "Sistemas de arquivos: inodes, links e journaling"
description: "Por que o nome de um arquivo no Linux não está armazenado junto com seu conteúdo."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [linux/permissoes-usuarios-e-grupos]
related: [linux/memoria-virtual-paginacao-e-page-fault, linux/linux-networking-troubleshooting]
fontes:
  - { titulo: "OSTEP: File System Implementation", url: "https://pages.cs.wisc.edu/~remzi/OSTEP/file-implementation.pdf" }
  - { titulo: "OSTEP: Crash Consistency, FSCK and Journaling", url: "https://pages.cs.wisc.edu/~remzi/OSTEP/file-journaling.pdf" }
  - { titulo: "ArchWiki: Ext4", url: "https://wiki.archlinux.org/title/Ext4" }
---

![Diagrama animado: os nomes relatorio.txt e copia-hard.txt apontam para o mesmo inode 20452246, com links=2, que aponta para os blocos de dados; o symlink atalho.txt aponta apenas para o texto relatorio.txt, um caminho](./img/inode-links.gif)

## Em 30 segundos

- O **inode** guarda tudo sobre o arquivo (dono, permissões, tamanho, onde estão os blocos), **menos o nome**. O nome fica no diretório, que é uma tabela nome → número do inode.
- Um **hard link** é mais um nome para o mesmo inode. Um **symlink** é um arquivo que guarda um caminho, e quebra se o caminho mudar.
- O espaço só é liberado quando o inode não tem mais nenhum nome **e** nenhum processo com o arquivo aberto. É a origem do clássico "apaguei o log e o disco continua cheio".

## Do nome ao conteúdo

```
Aplicação → caminho → diretório (nome → inode) → inode → blocos → disco
```

Um sistema de arquivos (ext4, XFS, Btrfs) organiza dados persistentes: nomeia arquivos, organiza diretórios, localiza conteúdo, controla permissões e gerencia espaço livre.

## Inode: o verdadeiro dono dos metadados

| No inode | No diretório |
|---|---|
| tipo, permissões, UID e GID | o nome |
| tamanho e timestamps | o número do inode |
| contador de links | |
| ponteiros para os blocos de dados | |

Como o nome mora no diretório, renomear dentro do mesmo filesystem é barato: só muda a entrada do diretório. Mover para **outro** filesystem é uma cópia seguida de remoção, porque o inode não pode atravessar de um para outro.

O número de inodes de um filesystem ext4 é definido na criação. É possível acabar com os inodes antes do espaço: milhões de arquivos pequenos (cache, sessões, filas em disco) dão `No space left on device` com `df -h` mostrando espaço sobrando. `df -i` mostra o outro lado.

## Na prática: nomes, inodes e links

Um arquivo, um hard link e um symlink:

```console
$ echo "receita: 42" > relatorio.txt
$ ln relatorio.txt copia-hard.txt
$ ln -s relatorio.txt atalho.txt
$ ls -li
20452247 lrwxrwxrwx 1 dev dev 13 Dec  2 16:10 atalho.txt -> relatorio.txt
20452246 -rw-rw-r-- 2 dev dev 12 Dec  2 16:10 copia-hard.txt
20452246 -rw-rw-r-- 2 dev dev 12 Dec  2 16:10 relatorio.txt
```

A primeira coluna é o número do inode: `relatorio.txt` e `copia-hard.txt` são o **mesmo** inode, com contador de links em 2. O symlink tem inode próprio, e seu tamanho (13 bytes) é o comprimento do texto `relatorio.txt`. Agora renomeando o original:

```console
$ mv relatorio.txt relatorio-2026.txt
$ cat copia-hard.txt
receita: 42
$ cat atalho.txt
cat: atalho.txt: No such file or directory
```

O hard link nem percebeu; o symlink quebrou, porque o caminho que ele guarda não existe mais. Apagando o "original":

```console
$ rm relatorio-2026.txt
$ stat -c '%n inode=%i links=%h' copia-hard.txt
copia-hard.txt inode=20452246 links=1
$ cat copia-hard.txt
receita: 42
```

Não existe original. Os dois nomes eram equivalentes, e os dados só seriam liberados ao remover o último.

### O log apagado que continua ocupando o disco

O segundo requisito para liberar espaço é nenhum processo ter o arquivo aberto. Num container Alpine, um processo escrevendo num log de 200 MB, e o log é apagado:

```console
$ rm /srv/app.log
$ ls /srv
$ du -sh /srv
4.0K	/srv
$ ls -l /proc/11/fd | grep deleted
l-wx------    1 root     root            64 Dec  2 19:11 1 -> /srv/app.log (deleted)
$ lsof +L1
COMMAND PID USER FD   TYPE DEVICE  SIZE/OFF NLINK     NODE NAME
sleep    11 root 1w   REG   0,61 209715200     0 10514476 /srv/app.log (deleted)
```

O `du` soma o que tem nome e diz 4 KB. O `df`, que olha o filesystem, continua contando os 200 MB. O `lsof +L1` lista exatamente esses arquivos: abertos e com zero links. A saída é reiniciar o processo ou truncar o arquivo pelo descritor, sem precisar parar nada:

```console
$ : > /proc/11/fd/1
```

Depois disso, o `df` mostrou os 200 MB de volta. Para logs, o certo é rotacionar com `copytruncate` ou mandar o processo reabrir o arquivo (o `postrotate` do logrotate), e não simplesmente apagar.

## Journaling

Uma operação como criar um arquivo mexe em várias estruturas: o inode, o bitmap de blocos livres, a entrada do diretório. Se a energia cair no meio, elas ficam inconsistentes. O **journal** registra a operação antes de aplicá-la:

```
1. grava a intenção no journal
2. aplica nas estruturas principais
3. marca a transação como concluída
```

Depois de uma queda, o filesystem relê o journal e completa ou descarta o que ficou pela metade, em segundos, em vez de um `fsck` varrendo o disco inteiro. O ext4, por padrão (`data=ordered`), registra só os metadados no journal, mas grava os dados antes de confirmar os metadados que apontam para eles.

> Journaling não substitui backup. Ele mantém a estrutura consistente depois de uma falha, mas não traz de volta um arquivo que alguém apagou.

## Alocação de blocos

- **Contígua**: blocos consecutivos. Ótima leitura sequencial, mas sofre fragmentação externa.
- **Encadeada**: cada bloco aponta para o próximo. Sem exigência de contiguidade, mas acesso aleatório lento.
- **Indexada**: uma estrutura de índice aponta para os blocos. É o que o inode faz; o ext4 usa *extents*, que descrevem faixas contíguas de blocos em vez de bloco a bloco.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `No space left on device` com espaço livre no `df -h` | inodes esgotados | `df -i` |
| `df` cheio e `du` não encontra os arquivos | arquivo apagado ainda aberto por um processo | `lsof +L1` |
| symlink "funciona aqui e não no servidor" | caminho relativo ou alvo ausente no destino | `readlink -f atalho` |
| `Invalid cross-device link` ao criar hard link | hard links não atravessam filesystems | use symlink ou copie |
| filesystem montado só leitura depois de erro | o kernel remontou `ro` ao detectar inconsistência | `dmesg` e `fsck` com o filesystem desmontado |

## Teste seu entendimento

<details>
<summary>Num diretório com um hard link, qual é o arquivo "original"?</summary>
<p>Nenhum. Os dois nomes apontam para o mesmo inode e são equivalentes. Apagar qualquer um deles só diminui o contador de links.</p>
</details>

<details>
<summary>O disco continua cheio depois de apagar um log de 10 GB. Por quê?</summary>
<p>Porque algum processo ainda tem o arquivo aberto. O inode só é liberado quando não tem nomes nem descritores abertos. <code>lsof +L1</code> mostra o processo; reiniciá-lo ou truncar o arquivo pelo <code>/proc/&lt;pid&gt;/fd</code> libera o espaço.</p>
</details>

<details>
<summary>Por que o symlink quebrou ao renomear o arquivo e o hard link não?</summary>
<p>O symlink guarda um caminho, que deixou de existir. O hard link aponta para o inode, que não mudou com o rename: só a entrada do diretório mudou.</p>
</details>
