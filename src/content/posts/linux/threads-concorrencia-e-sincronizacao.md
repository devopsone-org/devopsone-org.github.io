---
title: "Threads: concorrência, paralelismo e sincronização"
description: "Threads, concorrência e os mecanismos de sincronização para evitar race condition e deadlock."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [linux/memoria-virtual-paginacao-e-page-fault]
related: [cloud/resiliencia-timeout-retry-circuit-breaker, kubernetes/probes-e-resource-limits]
fontes:
  - { titulo: "OSTEP: Concurrency, An Introduction", url: "https://pages.cs.wisc.edu/~remzi/OSTEP/threads-intro.pdf" }
  - { titulo: "OSTEP: Common Concurrency Problems", url: "https://pages.cs.wisc.edu/~remzi/OSTEP/threads-bugs.pdf" }
  - { titulo: "LLNL: POSIX Threads Programming", url: "https://hpc-tutorials.llnl.gov/posix/" }
---

![Animação com duas raias de tempo paralelas: a Thread 1 deposita 50 e a Thread 2 saca 20 de um saldo de 100; as duas leem 100 antes de qualquer uma gravar, a Thread 1 grava 150 e a Thread 2 grava 80 por cima; o saldo termina em 80 quando o esperado era 130](./img/race-condition.gif)

## Em 30 segundos

- Threads do mesmo processo **compartilham a memória**. É isso que as torna rápidas para se comunicar e perigosas quando duas mexem no mesmo dado.
- `contador++` parece uma operação, mas são três: ler, somar e gravar. Se duas threads se intercalam no meio, uma atualização se perde, sem erro nenhum.
- Um **mutex** resolve, ao custo de serializar o trecho. Lock demais trava (deadlock); lock de menos corrompe dados em silêncio.

## Processo x thread

Uma thread é um fluxo de execução dentro de um processo. Threads do mesmo processo compartilham código, heap e arquivos abertos, mas cada uma tem a própria pilha (stack) e os próprios registradores.

| | Processo | Thread |
|---|---|---|
| Memória | isolada | compartilhada |
| Criação | pesada | leve |
| Troca de contexto | cara | mais barata |
| Falha | não afeta outros | pode derrubar todas |

No Linux, o kernel trata as duas como tarefas: uma thread é um processo criado com `clone()` compartilhando a memória do pai. Por isso elas aparecem no `top -H` e em `/proc/<pid>/task/`.

## Concorrência x paralelismo

- **Concorrência**: várias tarefas progridem no mesmo intervalo de tempo, intercaladas. Pode acontecer num único núcleo.
- **Paralelismo**: execução literalmente simultânea, em núcleos diferentes.

Concorrência é sobre estrutura; paralelismo é sobre execução física. Uma race condition precisa só de concorrência: num único núcleo, o escalonador pode interromper uma thread entre a leitura e a gravação e dar a vez à outra.

## Race condition e seção crítica

Quando duas threads acessam e modificam o mesmo dado sem sincronização, o resultado depende da ordem em que elas se intercalam. É o que o GIF mostra:

```
saldo = 100
Thread 1 (+50): lê 100 ............ grava 150
Thread 2 (−20): ....... lê 100 ............... grava 80
Esperado: 130 | obtido: 80 (ou 150, dependendo de quem grava por último)
```

O problema não é a soma nem a subtração. É que entre ler e gravar existe uma janela, e a outra thread trabalhou com um valor que já estava velho. O trecho que lê e grava o dado compartilhado é a **seção crítica**: ele precisa rodar inteiro, sem intercalação.

## Na prática: perdendo metade das somas

Duas threads somando 1 milhão de vezes cada no mesmo contador:

```c
// contador.c
#include <pthread.h>
#include <stdio.h>

#define N 1000000
long contador = 0;
pthread_mutex_t trava = PTHREAD_MUTEX_INITIALIZER;
int usar_mutex = 0;

void *incrementa(void *arg) {
    for (int i = 0; i < N; i++) {
        if (usar_mutex) pthread_mutex_lock(&trava);
        contador++;                      /* lê, soma, grava */
        if (usar_mutex) pthread_mutex_unlock(&trava);
    }
    return NULL;
}

int main(int argc, char **argv) {
    usar_mutex = argc > 1;
    pthread_t t1, t2;
    pthread_create(&t1, NULL, incrementa, NULL);
    pthread_create(&t2, NULL, incrementa, NULL);
    pthread_join(t1, NULL);
    pthread_join(t2, NULL);
    printf("esperado: %d  obtido: %ld\n", 2 * N, contador);
    return 0;
}
```

```console
$ gcc -O0 -pthread -o contador contador.c
$ ./contador
esperado: 2000000  obtido: 1080043
$ ./contador
esperado: 2000000  obtido: 971333
$ ./contador
esperado: 2000000  obtido: 1076881
```

Cerca de metade das somas se perdeu, e o número muda a cada execução. Nenhum erro, nenhum aviso. Com o mutex:

```console
$ ./contador mutex
esperado: 2000000  obtido: 2000000
```

Esse tipo de bug pode passar meses sem aparecer em teste e surgir só sob carga. Para caçá-lo, compile com o **ThreadSanitizer**, que instrumenta cada acesso à memória e aponta a linha:

```console
$ gcc -O0 -g -fsanitize=thread -pthread -o contador-tsan contador.c
$ ./contador-tsan
==================
WARNING: ThreadSanitizer: data race (pid=127012)
  Read of size 8 at 0x555555558040 by thread T2:
    #0 incrementa ./contador.c:12

  Previous write of size 8 at 0x555555558040 by thread T1:
    #0 incrementa ./contador.c:12

  Location is global 'contador' of size 8 at 0x555555558040
```

Em kernels recentes, o TSan pode falhar com `unexpected memory mapping` por causa da aleatorização de endereços. Rodar com `setarch $(uname -m) -R ./contador-tsan` resolve. Go tem o equivalente embutido (`go test -race`), e é uma boa opção para ligar no CI.

## Mecanismos de sincronização

- **Mutex**: só uma thread por vez dentro da seção crítica. As outras esperam.
- **Semáforo**: um mutex com contador. Permite até N threads ao mesmo tempo, útil para limitar acesso a um pool de conexões.
- **Operações atômicas**: o processador faz ler, somar e gravar numa instrução indivisível (`atomic_fetch_add` em C, `AtomicLong` em Java). Para um contador, é mais rápido que um mutex.
- **Monitor**: abstração da linguagem que junta os dados e a sincronização, como o `synchronized` do Java.

## Deadlock, starvation e livelock

![Animação com duas raias de tempo: a Thread 1 pega o lock A e a Thread 2 pega o lock B; em seguida a Thread 1 espera o B e a Thread 2 espera o A; uma linha vermelha marca a espera circular, em que nenhuma das duas avança](./img/deadlock.gif)

- **Deadlock**: threads esperam recursos umas das outras e ninguém avança. A Thread 1 segura o lock A e espera o B; a Thread 2 segura o B e espera o A. Precisa de quatro condições ao mesmo tempo: exclusão mútua, posse e espera, ausência de preempção e espera circular. Quebrar uma basta, e a mais fácil é a última: todas as threads pegam os locks **na mesma ordem**.
- **Starvation**: uma thread nunca consegue o recurso, porque outras sempre chegam antes, mesmo sem nada travado.
- **Livelock**: as threads reagem umas às outras o tempo todo, mudando de estado, mas sem progresso. É como duas pessoas que desviam para o mesmo lado no corredor, repetidamente.

O mesmo raciocínio vale fora de um processo. Dois Pods atualizando a mesma linha do banco, dois jobs do CI publicando a mesma tag, dois `terraform apply` no mesmo state: tudo isso é race condition entre processos, e a solução é a mesma ideia de lock (transação, lock do state, controle de concorrência no pipeline).

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| total que "não fecha" de vez em quando, sem erro | race condition numa seção crítica sem lock | ThreadSanitizer ou `go test -race` |
| aplicação para de responder com CPU em 0% | deadlock: threads esperando umas às outras | `jstack`, `gdb -p` ou `py-spy dump` e procure locks em espera |
| CPU em 100% e nenhum progresso | livelock, ou spin lock disputado | perfil com `perf top` |
| desempenho piora ao adicionar threads | contenção: todas disputando o mesmo lock | tempo de espera em lock no profiler |
| bug some quando se adiciona um `print` | o log muda o tempo e esconde a intercalação | é sinal clássico de race; use o sanitizer |

## Teste seu entendimento

<details>
<summary>Um programa com race condition roda numa máquina de um núcleo só. O bug pode acontecer?</summary>
<p>Pode. A race precisa só de concorrência, não de paralelismo. O escalonador pode interromper uma thread entre ler e gravar o valor e dar a vez à outra, exatamente como no GIF.</p>
</details>

<details>
<summary>Por que <code>contador++</code> não é seguro entre threads, se é uma linha só?</summary>
<p>Porque vira três operações na máquina: carregar o valor da memória, somar 1 e gravar de volta. Se outra thread grava entre a leitura e a gravação, uma das somas se perde.</p>
</details>

<details>
<summary>Duas threads precisam dos locks A e B. Qual a regra mais simples para evitar deadlock?</summary>
<p>Pegar os locks sempre na mesma ordem, por exemplo A antes de B, em todas as threads. Assim não existe espera circular: quem tem A espera por B, mas ninguém pode ter B esperando por A.</p>
</details>
