---
title: "HTTP x HTTPS"
description: "Métodos, status codes, versões do HTTP e onde o TLS entra no HTTPS."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos, redes/tcp-x-udp]
related: [redes/dns-sistema-de-nomes-de-dominio, redes/proxy-reverse-proxy-e-load-balancer, kubernetes/ingress-roteamento-http]
fontes:
  - { titulo: "MDN: Uma visão geral do HTTP", url: "https://developer.mozilla.org/pt-BR/docs/Web/HTTP/Overview" }
  - { titulo: "Cloudflare: O que é HTTPS?", url: "https://www.cloudflare.com/pt-br/learning/ssl/what-is-https/" }
  - { titulo: "Cloudflare: O que acontece em um handshake TLS?", url: "https://www.cloudflare.com/pt-br/learning/ssl/what-happens-in-a-tls-handshake/" }
---

![Diagrama de sequência animado do TLS 1.3 entre navegador, servidor TLS e aplicação: o ClientHello com key share abre a primeira ida e volta, o ServerHello com o certificado já volta cifrado; na segunda, o Finished segue junto com o GET /login cifrado; o servidor TLS repassa o GET em HTTP puro para a aplicação, e o 200 OK volta cifrado até o navegador](./img/tls13-sequencia.gif)

## Em 30 segundos

- **HTTP** é um protocolo de requisição e resposta em texto. **HTTPS** é o mesmo HTTP dentro de um túnel **TLS**, que dá confidencialidade, integridade e autenticação do servidor.
- No TLS 1.3, o handshake leva **um ida e volta** antes do primeiro byte de HTTP. A partir daí, quem está no caminho vê só o IP de destino e o nome do site, nunca a URL completa, os headers ou o corpo.
- O cadeado mostra que você está falando com o dono do domínio por um canal seguro. Ele não diz nada sobre a honestidade do site.

## Estrutura da comunicação

**HTTP (Hypertext Transfer Protocol)** segue o modelo requisição e resposta: o cliente envia uma requisição, o servidor devolve uma resposta.

```
GET /usuarios/42 HTTP/1.1
Host: api.exemplo.com
Accept: application/json
```

Uma requisição tem método, caminho, versão, headers e um corpo opcional. O header `Host` é o que permite que um mesmo IP sirva vários sites; no HTTPS, o mesmo papel é feito antes, no handshake, pelo **SNI**.

## Métodos principais

- **GET**: recupera a representação de um recurso.
- **POST**: envia dados para processamento ou criação.
- **PUT**: substitui o recurso inteiro.
- **PATCH**: alteração parcial.
- **DELETE**: remove.
- **HEAD**: igual ao GET, sem o corpo da resposta.
- **OPTIONS**: informa as opções de comunicação, usado no preflight de CORS.

**Safe methods** (GET, HEAD, OPTIONS) não deveriam mudar estado no servidor. **Idempotência**: repetir a mesma operação produz o mesmo efeito. GET, PUT e DELETE são idempotentes; POST geralmente não é, e por isso proxies e clientes não fazem retry automático de POST.

## Status codes

| Faixa | Significado | Exemplos |
|---|---|---|
| 1xx | Informacional | 100 Continue, 101 Switching Protocols |
| 2xx | Sucesso | 200 OK, 201 Created, 204 No Content |
| 3xx | Redirecionamento | 301 Moved Permanently, 304 Not Modified, 308 Permanent Redirect |
| 4xx | Erro do cliente | 400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found, 429 Too Many Requests |
| 5xx | Erro do servidor | 500 Internal Server Error, 502 Bad Gateway, 503 Service Unavailable, 504 Gateway Timeout |

O 401 pede para você se autenticar; o 403 nega mesmo sabendo quem você é. E os 502 e 504 quase sempre vêm de um proxy: o 502 diz que o backend respondeu algo inválido ou recusou a conexão, o 504 diz que ele não respondeu a tempo.

## Onde o TLS entra

O TLS fica entre o TCP e o HTTP. O HTTP não muda: os mesmos métodos, headers e status, só que trafegando cifrados.

```
HTTP:   HTTP  →  TCP :80  →  IP
HTTPS:  HTTP  →  TLS  →  TCP :443  →  IP
HTTP/3: HTTP  →  QUIC (TLS embutido)  →  UDP :443  →  IP
```

O TLS entrega três garantias:

- **Confidencialidade**: ninguém no caminho lê o conteúdo.
- **Integridade**: ninguém altera o conteúdo sem que a conexão quebre.
- **Autenticação do servidor**: o certificado prova que quem responde controla o domínio.

## O handshake do TLS 1.3

1. **ClientHello**: o navegador manda as versões e cifras que aceita, o nome do site (SNI) e já uma parte da troca de chaves (*key share*).
2. **ServerHello**: o servidor escolhe a cifra e completa a troca de chaves. A partir daqui, tudo é cifrado, inclusive o **certificado** e a assinatura que prova a posse da chave privada.
3. O navegador valida o certificado: a cadeia até uma CA confiável, a validade e se o nome bate com o domínio acessado.
4. **Finished** dos dois lados, e o HTTP começa.

No TLS 1.2 eram dois ida e volta. O 1.3 economiza um e removeu as cifras antigas. Numa conexão com 100 ms de latência, são 100 ms a menos antes de cada primeira requisição.

O certificado não é emitido para o servidor, e sim para o **nome**. Por isso, quando você acessa pelo IP ou por outro nome, a validação falha, mesmo com o servidor certo.

## Na prática: vendo o handshake

Um certificado autoassinado e um servidor TLS de teste, tudo local:

```bash
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes \
  -keyout key.pem -out cert.pem -days 1 \
  -subj /CN=localhost -addext subjectAltName=DNS:localhost

openssl s_server -accept 8443 -cert cert.pem -key key.pem -www
```

Em outro terminal, o `curl -v` mostra cada mensagem do handshake. O `--cacert` diz ao curl para confiar nesse certificado:

```console
$ curl -v --cacert cert.pem https://localhost:8443/ -o /dev/null
* Connected to localhost (::1) port 8443
* ALPN: curl offers h2,http/1.1
* TLSv1.3 (OUT), TLS handshake, Client hello (1):
* TLSv1.3 (IN), TLS handshake, Server hello (2):
* TLSv1.3 (IN), TLS handshake, Encrypted Extensions (8):
* TLSv1.3 (IN), TLS handshake, Certificate (11):
* TLSv1.3 (IN), TLS handshake, CERT verify (15):
* TLSv1.3 (IN), TLS handshake, Finished (20):
* TLSv1.3 (OUT), TLS change cipher, Change cipher spec (1):
* TLSv1.3 (OUT), TLS handshake, Finished (20):
* SSL connection using TLSv1.3 / TLS_AES_256_GCM_SHA384 / X25519 / id-ecPublicKey
*  SSL certificate verify ok.
> GET / HTTP/1.1
< HTTP/1.0 200 ok
```

Dá para ler o handshake do GIF linha a linha: o `Client hello` sai, o `Server hello` volta, e, a partir das `Encrypted Extensions`, tudo chega cifrado, inclusive o `Certificate` e o `CERT verify`. A linha `Change cipher spec` existe no TLS 1.3 só por compatibilidade com middleboxes antigos. O `ALPN` é onde cliente e servidor combinam HTTP/2 ou HTTP/1.1; esse servidor de teste não ofereceu nenhum, e ficou o 1.1.

Sem o `--cacert`, o curl recusa, como um navegador faria:

```console
$ curl https://localhost:8443/
curl: (60) SSL certificate problem: self-signed certificate
```

E para inspecionar um certificado, local ou de um servidor real:

```console
$ openssl x509 -in cert.pem -noout -subject -issuer -enddate -ext subjectAltName
subject=CN = localhost
issuer=CN = localhost
notAfter=Dec  3 03:30:41 2026 GMT
X509v3 Subject Alternative Name:
    DNS:localhost
```

`subject` igual a `issuer` é a marca de um autoassinado. Num certificado público, o `issuer` é a CA, e o `subjectAltName` lista os nomes válidos; o `CN` sozinho já não é considerado pelos navegadores. Para um servidor remoto, troque o arquivo por `openssl s_client -connect site:443 -servername site </dev/null | openssl x509 -noout -enddate`.

## Onde o TLS termina

Em produção, o TLS raramente vai até a aplicação. Ele **termina** num load balancer, num [[proxy-reverse-proxy-e-load-balancer|reverse proxy]] ou no [[ingress-roteamento-http|Ingress]] do Kubernetes, e a aplicação recebe HTTP puro na rede interna, como no último passo do GIF. Isso centraliza certificados e renovação num ponto só.

O custo é que o trecho interno fica em texto claro. Em redes compartilhadas ou com requisitos de compliance, a solução é cifrar de novo até o backend, ou usar um service mesh com **mTLS** entre os serviços.

## HTTP/1.1, HTTP/2 e HTTP/3

- **HTTP/1.1**: conexões persistentes, mas uma requisição por vez em cada conexão. Navegadores abrem várias conexões em paralelo para compensar.
- **HTTP/2**: várias requisições multiplexadas numa conexão TCP, com headers comprimidos. Na prática, só sobre TLS, negociado via ALPN.
- **HTTP/3**: usa QUIC sobre UDP. Uma perda de pacote atrasa só o stream afetado, sem travar os outros como acontece no TCP. O TLS 1.3 é parte do QUIC.

## Stateless e cookies

HTTP é **stateless**: para o protocolo, cada requisição é independente. A sensação de sessão que os sites passam é construída por cima, com cookies ou tokens. Num cookie de sessão, três atributos fazem diferença: `Secure` (só trafega em HTTPS), `HttpOnly` (o JavaScript não lê) e `SameSite` (limita o envio em requisições vindas de outros sites).

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `certificate has expired` | renovação automática falhou | `openssl s_client ... \| openssl x509 -noout -enddate` |
| `unable to get local issuer certificate` | servidor não envia a cadeia intermediária | `openssl s_client -showcerts` mostra só um certificado |
| `no alternative certificate subject name matches` | acesso por IP ou por um nome fora do certificado | confira o `subjectAltName` |
| funciona no navegador, falha no `curl` ou no Java | o navegador completa a cadeia sozinho, o cliente não | mesma causa da cadeia incompleta |
| página em HTTPS com imagens quebradas | *mixed content*: recursos carregados por `http://` | console do navegador |
| redirect infinito atrás do load balancer | a app não sabe que o cliente usou HTTPS e redireciona de novo | header `X-Forwarded-Proto` |
| 502 logo depois de mudar o backend para HTTPS | proxy falando HTTP com um backend que espera TLS, ou o contrário | logs do proxy |

> Use `-k` (ou `--insecure`) no curl só para diagnosticar. Em script ou código de produção, ele desliga exatamente a verificação que impede um ataque man-in-the-middle, e costuma ficar esquecido lá por anos.

## Teste seu entendimento

<details>
<summary>Numa rede pública, alguém captura o tráfego de uma visita a <code>https://banco.exemplo.com/extrato?conta=123</code>. O que essa pessoa consegue ver?</summary>
<p>O IP de destino e o nome <code>banco.exemplo.com</code>, que vai no SNI e na consulta DNS. O caminho <code>/extrato?conta=123</code>, os headers, os cookies e o corpo vão cifrados.</p>
</details>

<details>
<summary>O certificado é válido, emitido por uma CA confiável, mas o acesso por <code>https://10.0.0.5</code> dá erro. Por quê?</summary>
<p>O certificado vale para os nomes listados no <code>subjectAltName</code>, não para o servidor. Acessando pelo IP, o nome não bate e a validação falha, mesmo sendo o servidor certo.</p>
</details>

<details>
<summary>Por que o TLS 1.3 deixa o primeiro acesso a um site mais rápido que o 1.2?</summary>
<p>O handshake do 1.3 precisa de um ida e volta, contra dois do 1.2, porque o cliente já envia sua parte da troca de chaves no ClientHello. Cada ida e volta a menos é uma latência de rede inteira economizada antes da primeira requisição.</p>
</details>
