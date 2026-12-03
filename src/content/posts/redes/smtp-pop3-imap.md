---
title: "SMTP, POP3 e IMAP: protocolos de e-mail"
description: "Um protocolo envia, dois protocolos diferentes de recebimento com filosofias opostas sobre onde a mensagem deveria viver."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/tcp-x-udp]
related: [redes/dns-sistema-de-nomes-de-dominio]
fontes:
  - { titulo: "Cloudflare: O que é SMTP?", url: "https://www.cloudflare.com/pt-br/learning/email-security/what-is-smtp/" }
  - { titulo: "Postfix: Basic Configuration", url: "https://www.postfix.org/BASIC_CONFIGURATION_README.html" }
  - { titulo: "RFC 7505: A \"Null MX\" No Service Resource Record", url: "https://datatracker.ietf.org/doc/html/rfc7505" }
---

![Diagrama de sequência animado com Bob, Postfix, Dovecot e Ana: Bob entrega uma mensagem para ana por SMTP na porta 25, o Postfix grava no Maildir, Ana lê por POP3 na porta 110 e cria uma pasta por IMAP na porta 143, e uma tentativa de Bob de enviar para um domínio de fora é recusada com o código 454](./img/smtp-pop3-imap.gif)

## Em 30 segundos

- **SMTP** leva a mensagem: do cliente ao servidor do remetente (porta 587, autenticado) e entre servidores (porta 25), guiado pelo registro **MX** do domínio de destino.
- **POP3** baixa as mensagens para o cliente. **IMAP** deixa tudo no servidor e sincroniza pastas e flags entre vários dispositivos.
- Os três são protocolos de texto: dá para conversar com eles à mão, linha por linha. Por isso mesmo, sem TLS, tudo passa legível, inclusive a senha.

## O fluxo geral

```
Remetente → Cliente de E-mail → Servidor do Remetente (SMTP) → Servidor do Destinatário → Destinatário (IMAP/POP3)
```

## SMTP (Simple Mail Transfer Protocol)

Função principal: **envio** de mensagens e transferência entre servidores de e-mail.

- **TCP 25**: transferência SMTP entre servidores em muitos cenários.
- **TCP 587**: submissão autenticada de mensagens (o mais comum para clientes enviarem hoje).
- **TCP 465**: submissão SMTP sobre TLS implícito em usos modernos.

O SMTP funciona no modelo **store and forward**: servidores podem receber, armazenar temporariamente e encaminhar mensagens ao próximo servidor no caminho até o destino.

MX + SMTP: o remetente consulta o DNS por registros **MX** do domínio de destino para saber qual servidor recebe e-mails daquele domínio, e então envia via SMTP para esse servidor.

## POP3 (Post Office Protocol version 3)

Função: acessar mensagens mantidas em servidor, com filosofia clássica de **baixar** as mensagens para o cliente, com possibilidade de remoção do servidor conforme configuração.

- **TCP 110**: POP3 tradicional.
- **TCP 995**: POP3 sobre TLS.

## IMAP (Internet Message Access Protocol)

Função: manter mensagens organizadas **no servidor**; clientes sincronizam o estado (pastas, mensagens, sinalizadores/flags, status de leitura).

- **TCP 143**: IMAP tradicional.
- **TCP 993**: IMAP sobre TLS.

## POP3 x IMAP

| | POP3 | IMAP |
|---|---|---|
| Modelo | Mais simples, baixa e (às vezes) remove | Mantém estado no servidor |
| Sincronização | Menor foco | Sincroniza pastas e mensagens |
| Multi-dispositivo | Menos adequado | Adequado a múltiplos dispositivos |

## Na prática: uma mensagem do envio à leitura

No laboratório, um container roda o **Postfix** (MTA, recebe por SMTP e grava a mensagem na caixa) e o **Dovecot** (servidor POP3 e IMAP), atendendo o domínio `lab.example`. A usuária `ana` tem uma caixa no formato Maildir. As sessões abaixo foram feitas à mão, com um script que manda cada linha (`C:`) e mostra a resposta do servidor (`S:`).

### SMTP: a entrega

```console
S: 220 mail.lab.example ESMTP Postfix
C: EHLO cliente.example.net
S: 250-mail.lab.example
S: 250-PIPELINING
S: 250-SIZE 10240000
...
S: 250 CHUNKING
C: MAIL FROM:<bob@example.net>
S: 250 2.1.0 Ok
C: RCPT TO:<ana@lab.example>
S: 250 2.1.5 Ok
C: DATA
S: 354 End data with <CR><LF>.<CR><LF>
C: From: Bob <bob@example.net>
C: To: Ana <ana@lab.example>
C: Subject: Relatorio de vendas
C:
C: Segue o relatorio.
C: .
S: 250 2.0.0 Ok: queued as 301FAA0826D
C: QUIT
S: 221 2.0.0 Bye
```

Repare que há dois endereços de cada lado. `MAIL FROM` e `RCPT TO` formam o **envelope**, que é o que o servidor usa para entregar. `From:` e `To:` são cabeçalhos dentro da mensagem, o que o cliente de e-mail mostra. Eles podem ser diferentes, e é por isso que existe SPF, DKIM e DMARC para verificar o remetente. O ponto sozinho numa linha encerra a mensagem. No log do Postfix:

```console
postfix/local[185]: 301FAA0826D: to=<ana@lab.example>, relay=local, delay=13, ..., status=sent (delivered to maildir)
```

Agora a mesma conexão tentando mandar para um domínio que esse servidor não atende:

```console
C: RCPT TO:<alguem@example.org>
S: 454 4.7.1 <alguem@example.org>: Relay access denied
```

É a proteção contra **open relay**: o Postfix só aceita mensagens para os próprios domínios, ou de quem está em `mynetworks` ou autenticado. Códigos 2xx são sucesso, 4xx são falhas temporárias (o remetente tenta de novo depois) e 5xx são definitivas.

### POP3: baixar

```console
S: +OK Dovecot ready.
C: USER ana
S: +OK
C: PASS SenhaDaAna-1
S: +OK Logged in.
C: STAT
S: +OK 1 484
C: RETR 1
S: +OK 484 octets
S: Return-Path: <bob@example.net>
S: Delivered-To: ana@lab.example
S: Received: from cliente.example.net (...)
S: 	by mail.lab.example (Postfix) with ESMTP id 301FAA0826D
...
S: Subject: Relatorio de vendas
S:
S: Segue o relatorio.
S: .
C: QUIT
```

O POP3 trabalha com a caixa de entrada como uma lista numerada: quantas mensagens (`STAT`), baixar uma (`RETR`), apagar (`DELE`). Não existe pasta. Os cabeçalhos `Received` foram acrescentados pelo servidor, e é lendo eles de baixo para cima que se rastreia o caminho de uma mensagem.

### IMAP: sincronizar

Trecho da sessão:

```console
C: a1 LOGIN ana SenhaDaAna-1
S: a1 OK [CAPABILITY IMAP4rev1 ...] Logged in
C: a2 SELECT INBOX
S: * 1 EXISTS
S: a2 OK [READ-WRITE] Select completed
C: a3 FETCH 1 (FLAGS BODY.PEEK[HEADER.FIELDS (SUBJECT FROM)])
S: * 1 FETCH (FLAGS (\Seen $HasNoAttachment) BODY[HEADER.FIELDS (SUBJECT FROM)] {61}
S: From: Bob <bob@example.net>
S: Subject: Relatorio de vendas
S: a3 OK Fetch completed
C: a5 CREATE Clientes
S: a5 OK Create completed
C: a6 LIST "" "*"
S: * LIST (\HasNoChildren) "." Clientes
S: * LIST (\HasNoChildren) "." INBOX
```

Cada comando IMAP leva uma etiqueta (`a1`, `a2`...) porque o protocolo permite vários comandos em andamento ao mesmo tempo. A mensagem já veio com a flag `\Seen`: o Dovecot marcou como lida quando o POP3 a baixou, e o estado ficou guardado no servidor. No disco, a flag está no próprio nome do arquivo, e a pasta nova virou um diretório:

```console
Maildir/cur/1796240946.V3fIa08271M322313.mail:2,Sa
Maildir/.Clientes
```

Esse é o modelo do IMAP: o celular, o notebook e o webmail veem as mesmas pastas e as mesmas flags, porque tudo vive no servidor.

### Encontrando o servidor de destino

Para entregar a `ana@lab.example` a partir de outro servidor, o MTA de origem consulta o MX do domínio. Um caso real e curioso:

```console
$ dig +short MX example.com
0 .
```

É um *null MX* (RFC 7505): o domínio declara que não recebe e-mail, e servidores que respeitam o padrão recusam a mensagem na hora, em vez de tentar entregar por dias.

## MUA, MTA e MDA

```
MUA (cliente) → MTA (transfere entre servidores) → MTA → MDA (entrega na caixa) → Mailbox
```

- **MUA (Mail User Agent)**: cliente usado pelo usuário.
- **MTA (Mail Transfer Agent)**: transfere mensagens entre servidores.
- **MDA (Mail Delivery Agent)**: entrega a mensagem à caixa postal final.

## MIME

**Multipurpose Internet Mail Extensions** permite representar anexos, diferentes tipos de conteúdo, caracteres além do ASCII clássico e mensagens multipart.

## Riscos operacionais

- **Open Relay**: servidor configurado para retransmitir mensagens indiscriminadamente pode ser abusado para envio de spam. Deve ser evitado.
- **Autenticação**: submissão de e-mail pelo usuário normalmente exige autenticação, diferente da simples retransmissão aberta que caracteriza o risco acima.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Relay access denied` (454 ou 554) ao enviar pelo cliente | cliente mandando pela porta 25 sem autenticar | use a 587 com autenticação (STARTTLS) ou a 465 |
| mensagens caem no spam ou são recusadas no destino | SPF, DKIM ou DMARC ausentes ou errados | cabeçalho `Authentication-Results` da mensagem recebida |
| servidor recebe, mas a mensagem nunca chega | erro 4xx do destino, mensagem parada na fila | `postqueue -p` (Postfix) e o log do MTA |
| e-mails somem do celular depois de abrir no PC | POP3 configurado para apagar do servidor após baixar | protocolo da conta no cliente; troque para IMAP |
| ninguém de fora consegue mandar para o domínio | MX ausente ou apontando para o lugar errado | `dig MX dominio` e `nc -v servidor 25` de fora da rede |

## Teste seu entendimento

<details>
<summary>Qual a diferença entre <code>MAIL FROM</code> e o cabeçalho <code>From:</code>?</summary>
<p><code>MAIL FROM</code> é o remetente do envelope, usado na conversa SMTP e para onde voltam os avisos de falha. <code>From:</code> é um cabeçalho dentro da mensagem, o que aparece para o leitor. Os dois podem divergir, e SPF, DKIM e DMARC existem para verificar essa relação.</p>
</details>

<details>
<summary>No laboratório, por que a mensagem já estava marcada como lida no IMAP?</summary>
<p>Porque antes ela tinha sido baixada pelo POP3, e o Dovecot registrou a flag <code>\Seen</code> no servidor. No IMAP, o estado da caixa vive no servidor e todo cliente que conecta vê o mesmo.</p>
</details>

<details>
<summary>O que significa responder com código 4xx em vez de 5xx no SMTP?</summary>
<p>4xx é falha temporária: o servidor de origem guarda a mensagem na fila e tenta de novo mais tarde. 5xx é definitiva: a mensagem volta para o remetente com um aviso de erro.</p>
</details>
