---
title: "Memória virtual: paginação, TLB e page fault"
description: "Como cada processo enxerga seu próprio espaço de endereçamento e como a tradução para memória física funciona por baixo."
date: 2026-09-27
updatedDate: 2026-12-02
related: [linux/threads-concorrencia-e-sincronizacao, kubernetes/probes-e-resource-limits]
fontes:
  - { titulo: "OSTEP: Paging, Introduction", url: "https://pages.cs.wisc.edu/~remzi/OSTEP/vm-paging.pdf" }
  - { titulo: "OSTEP: Paging, Faster Translations (TLBs)", url: "https://pages.cs.wisc.edu/~remzi/OSTEP/vm-tlbs.pdf" }
  - { titulo: "LWN: What every programmer should know about memory", url: "https://lwn.net/Articles/250967/" }
---

![Animação em binário de um endereço virtual de 32 bits, 0x08049A3C: os 20 bits da esquerda são o número da página, que vai para a page table; um AND com 0xFFF isola os 12 bits da direita, o offset 0xA3C, que não muda na tradução](./img/memoria-pagina-offset.gif)

## Em 30 segundos

- Cada processo enxerga um espaço de endereços **virtual** e só dele. O kernel e a MMU traduzem cada endereço para a memória física, página por página (4 KiB no x86).
- Memória é entregue **sob demanda**: `malloc` de 512 MiB não ocupa 512 MiB de RAM até o programa escrever nas páginas.
- **Page fault** é o mecanismo normal que faz essa entrega. Só vira problema quando é *major* (vai ao disco) e frequente: aí o sistema entra em thrashing.

## Por que memória virtual existe

Cada processo recebe seu próprio espaço de endereçamento, isolado dos demais. Isso dá proteção (um processo não lê a memória do outro), flexibilidade (o kernel decide onde cada página fica de verdade) e permite reservar mais memória do que a RAM física, desde que nem tudo seja usado ao mesmo tempo.

```
Processo A: endereço 0x08049A3C → frame físico 12
Processo B: endereço 0x08049A3C → frame físico 40
```

O mesmo endereço virtual em processos diferentes aponta para lugares físicos diferentes.

## Paginação, page table e TLB

A memória virtual é dividida em **páginas**; a física, em **frames** do mesmo tamanho. O endereço virtual tem duas partes, como no GIF: o **número da página**, que é traduzido, e o **offset** dentro dela, que passa direto. Com páginas de 4 KiB (2¹²), o offset são os 12 bits finais.

```
CPU → endereço virtual → TLB (cache) ──acerto──→ frame físico
                            │
                          falha → page table (na RAM) → frame físico
```

A **TLB** é um cache, dentro da CPU, das traduções recentes página → frame. Ela guarda só traduções, não dados. Um acerto evita percorrer a page table, que no x86-64 tem 4 ou 5 níveis.

**Huge pages** (2 MiB ou 1 GiB) fazem uma entrada da TLB cobrir 512 ou 262.144 vezes mais memória. Bancos de dados e JVMs grandes ganham desempenho com elas. No Linux, as *transparent huge pages* podem ficar em `always`, `madvise` (só para quem pede) ou `never`.

## Page fault

Acontece quando o processo acessa uma página sem frame físico associado naquele momento.

| Tipo | O que acontece | Custo |
|---|---|---|
| **Minor** | a página não precisa vir do disco: memória nova sendo entregue, ou página que já está no cache | microssegundos |
| **Major** | a página precisa ser lida do disco (swap ou arquivo mapeado) | milissegundos |
| **Inválido** | endereço fora do espaço do processo, ou escrita em página só leitura | `SIGSEGV`: *segmentation fault* |

```
1. processo acessa a página
2. a MMU não acha a tradução e gera a exceção
3. o kernel aloca um frame (ou lê do disco) e atualiza a page table
4. a instrução é executada de novo, agora com sucesso
```

## Na prática: memória sob demanda

Um programa em C que reserva 512 MiB e conta os page faults com `getrusage`:

```c
long pag = sysconf(_SC_PAGESIZE);
size_t tam = 512UL * 1024 * 1024;
char *p = malloc(tam);
rss("depois do malloc:");
for (size_t i = 0; i < tam; i += passo) p[i] = 1;   /* toca 1 byte a cada passo */
rss("depois de tocar as páginas:");
```

Tocando um byte em **cada página** (passo de 4096):

```console
$ getconf PAGESIZE
4096
$ ./paginas
depois do malloc:            VmRSS:	    1344 kB
  page faults até aqui: 8
depois de tocar as páginas: VmRSS:	  525824 kB
  page faults até aqui: 131081 (páginas de 4096 bytes: 131072)
```

O `malloc` de 512 MiB não mudou o uso de RAM (`VmRSS`). Cada primeira escrita numa página gerou um page fault, e foram 131.072 páginas, um fault para cada. Agora tocando um byte a cada **2 MiB**:

```console
$ ./paginas 2097152
depois do malloc:            VmRSS:	    1348 kB
  page faults até aqui: 8
depois de tocar as páginas: VmRSS:	    2620 kB
  page faults até aqui: 266 (páginas de 4096 bytes: 131072)
```

Os mesmos 512 MiB reservados, mas só 256 páginas tocadas, e o processo usa 2,6 MB de RAM. É isso que permite ao Linux aceitar reservas maiores que a memória (o *overcommit*), e é também por isso que um container pode passar meses abaixo do limite e estourar de repente quando a aplicação finalmente usa o que alocou.

## Thrashing e OOM

Quando o conjunto de páginas em uso (*working set*) não cabe na RAM, o kernel passa a tirar páginas para o swap e trazer de volta logo depois. O sistema gasta mais tempo com major faults do que trabalhando: é o **thrashing**. Sem swap, ou com o limite de memória de um cgroup estourado, quem age é o **OOM killer**, que encerra um processo para liberar memória. No Kubernetes, isso aparece como `OOMKilled` no status do container.

## Copy-on-write e fragmentação

- **Copy-on-write**: depois de um `fork()`, pai e filho compartilham as mesmas páginas, marcadas como só leitura. A cópia só acontece, página por página, quando um dos dois escreve. É o que torna o `fork()` barato.
- **Fragmentação interna**: a última página de uma alocação raramente é usada por inteiro. Com páginas de 4 KiB, o desperdício é pequeno; com huge pages de 2 MiB, pode ser grande.
- **Fragmentação externa**: memória livre picada em pedaços pequenos. A paginação evita esse problema para a memória virtual, mas ele reaparece quando o kernel precisa de frames físicos contíguos, como para montar uma huge page.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| sistema lento com disco a 100% e CPU ociosa | thrashing: working set maior que a RAM | `vmstat 1`, colunas `si`/`so` (swap in/out) |
| container reiniciando com `OOMKilled` | uso real passou do limit do cgroup | `kubectl describe pod`, `Last State` |
| processo morto sem aviso no log da aplicação | OOM killer do kernel | `dmesg` ou `journalctl -k`, procure `Out of memory` |
| `Segmentation fault` | acesso a endereço inválido (bug na aplicação) | core dump e `gdb`; `dmesg` mostra o endereço |
| latência alta e irregular em banco de dados | compactação de transparent huge pages | `/sys/kernel/mm/transparent_hugepage/enabled` e a recomendação do banco |

## Teste seu entendimento

<details>
<summary>Um <code>malloc</code> de 1 GiB retornou com sucesso. O processo já usa 1 GiB de RAM?</summary>
<p>Não. O kernel só reservou o espaço de endereços. Os frames físicos são entregues página por página, via page fault, quando o programa escreve em cada uma, como mostrou o <code>VmRSS</code> no laboratório.</p>
</details>

<details>
<summary>Qual a diferença de custo entre um minor e um major page fault?</summary>
<p>O minor resolve sem disco: entrega uma página nova ou que já está na memória, em microssegundos. O major precisa ler do disco (swap ou arquivo), em milissegundos, milhares de vezes mais lento.</p>
</details>

<details>
<summary>No endereço 0x08049A3C com páginas de 4 KiB, qual parte muda na tradução para o endereço físico?</summary>
<p>Só o número da página, os 20 bits de cima (0x08049), que a page table troca pelo número do frame. O offset, os 12 bits de baixo (0xA3C), continua igual.</p>
</details>
