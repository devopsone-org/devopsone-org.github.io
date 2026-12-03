---
title: "DNS: sistema de nomes de domínio"
description: "Como nomes legíveis por humanos viram endereços IP, e os tipos de registro que mais aparecem no dia a dia."
date: 2026-09-27
updatedDate: 2026-12-01
prerequisites: [redes/modelo-tcpip-camadas-e-protocolos]
related: [redes/dhcp-configuracao-automatica-de-rede, redes/http-x-https, linux/linux-networking-troubleshooting]
fontes:
  - { titulo: "Cloudflare: O que é DNS?", url: "https://www.cloudflare.com/pt-br/learning/dns/what-is-dns/" }
  - { titulo: "Cloudflare: Registros DNS", url: "https://www.cloudflare.com/pt-br/learning/dns/dns-records/" }
  - { titulo: "Julia Evans: How DNS Works", url: "https://howdns.works/" }
---

![Animação passo a passo: o cliente pergunta ao resolver, que consulta o root, depois o TLD .com e por fim o servidor autoritativo, guarda a resposta em cache e devolve ao cliente](./img/dns-resolucao.gif)

## Em 30 segundos

- O DNS traduz nomes em informações, quase sempre em endereços IP.
- Quem faz o trabalho pesado é o **resolver recursivo**: ele pergunta ao root, ao TLD e ao servidor autoritativo, um de cada vez.
- O **TTL** define quanto tempo a resposta fica em cache. É por isso que uma troca de IP "demora a propagar".

## Função principal

O **Domain Name System** resolve nomes para informações associadas. O uso mais comum é resolver nomes para endereços IP.

```
www.exemplo.com → DNS → 203.0.113.10
```

## Hierarquia DNS

```
. (root) → .com (TLD) → exemplo.com (domínio) → www.exemplo.com (FQDN)
```

- **Root**: topo lógico da hierarquia. São 13 nomes (`a` a `m.root-servers.net`), servidos por centenas de instâncias via anycast.
- **TLD (Top-Level Domain)**: `.com`, `.org`, `.gov`, `.br`.
- **Domínio**: zona administrada dentro da hierarquia.
- **FQDN**: nome completo de um host dentro da hierarquia DNS.

## Como a resolução acontece

O GIF do topo mostra a consulta completa, com o cache vazio:

1. O **stub resolver** do sistema operacional pergunta ao resolver configurado em `/etc/resolv.conf` (o do provedor, da empresa ou um público como `1.1.1.1`).
2. O resolver pergunta ao **root**, que não sabe o IP, mas responde com os servidores do `.com`.
3. O resolver pergunta ao **TLD**, que responde com os servidores `NS` de `exemplo.com`.
4. O resolver pergunta ao **autoritativo**, que devolve o registro `A` oficial.
5. O resolver guarda a resposta em cache pelo TTL e responde ao cliente.

Repare que existem dois papéis aqui:

- **Recursiva**: entre o cliente e o resolver. O resolver assume a responsabilidade de trazer a resposta final.
- **Iterativa**: entre o resolver e os outros servidores. Cada um devolve só uma referência ("pergunte ali") e o resolver segue sozinho.

Na prática, os passos 2 e 3 quase nunca acontecem, porque o resolver já tem em cache os servidores do root e dos TLDs mais usados.

## Registros mais cobrados

| Registro | Para que serve | Exemplo |
|---|---|---|
| **A** | nome → IPv4 | `www → 203.0.113.10` |
| **AAAA** | nome → IPv6 | `www → 2001:db8::10` |
| **CNAME** | apelido para outro nome | `blog → www.exemplo.com.` |
| **MX** | servidores de e-mail do domínio | `10 mail.exemplo.com.` |
| **NS** | servidores autoritativos da zona | `ns1.exemplo.com.` |
| **TXT** | texto livre (SPF, DKIM, validação) | `"v=spf1 -all"` |
| **PTR** | reverso, IP → nome | `10.113.0.203.in-addr.arpa` |
| **SOA** | dados administrativos da zona | serial, refresh, TTL negativo |
| **SRV** | serviço, porta e host | `_ldap._tcp.dc._msdcs` no AD |

## Servidor autoritativo, cache e TTL

- **Servidor autoritativo**: possui as informações oficiais de uma zona.
- **Cache**: respostas guardadas temporariamente para reduzir latência e repetição de consultas. Existe no resolver, no sistema operacional e até no navegador.
- **TTL no DNS**: indica por quantos segundos uma resposta pode ficar em cache. Não é o mesmo TTL do cabeçalho IP, apesar do nome.

Uma consequência prática: antes de migrar um serviço de IP, baixe o TTL do registro (por exemplo, de 3600 para 60) com pelo menos um TTL antigo de antecedência. Assim, na hora da troca, os caches expiram em um minuto em vez de uma hora.

## Na prática: vendo a resolução com dig

O `dig` vem no pacote `dnsutils` (Debian/Ubuntu) ou `bind-utils` (RHEL). As saídas abaixo usam `exemplo.com` com IPs de documentação; para testar de verdade, troque por `example.com` ou por um domínio seu.

Consulta simples, com a seção de resposta:

```console
$ dig www.exemplo.com +noall +answer
www.exemplo.com.   300   IN   A   203.0.113.10
```

O `300` é o TTL restante. Rode de novo alguns segundos depois e veja o número cair: a resposta está vindo do cache do resolver.

Para ver o caminho completo do GIF, sem cache, use `+trace`. O próprio `dig` passa a fazer o papel do resolver e pergunta a cada nível:

```bash
dig +trace www.exemplo.com
```

A saída mostra, em blocos, os servidores `NS` do root, depois os do `.com`, depois os de `exemplo.com` e, no fim, o registro `A`. Em algumas redes corporativas o `+trace` falha porque o firewall só permite DNS para o resolver interno, o que também é uma informação útil.

Outros comandos que valem a pena guardar:

```bash
dig exemplo.com MX +short          # servidores de e-mail
dig -x 203.0.113.10 +short         # resolução reversa (PTR)
dig @1.1.1.1 www.exemplo.com       # pergunta a um resolver específico
dig exemplo.com NS +short          # quem é autoritativo pela zona
resolvectl status                  # qual resolver o systemd-resolved usa
```

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `ping 8.8.8.8` funciona, `ping nome` não | resolver fora ou mal configurado | `cat /etc/resolv.conf` e `dig @1.1.1.1 nome` |
| `NXDOMAIN` | o nome não existe na zona | `dig nome NS` e confira a zona no autoritativo |
| `SERVFAIL` | o resolver não conseguiu uma resposta válida (DNSSEC quebrado é comum) | `dig nome +cd`: se funcionar, é validação DNSSEC |
| mudou o IP e parte dos usuários ainda cai no antigo | caches respeitando o TTL antigo | `dig nome +noall +answer` em resolvers diferentes |
| funciona pelo IP, falha pelo nome só na sua máquina | entrada esquecida em `/etc/hosts` | `getent hosts nome` |

## Confusões comuns

- **DNS usa UDP ou TCP na porta 53**: UDP nas consultas comuns; TCP em respostas grandes e transferência de zona.
- **DNSSEC** garante autenticidade e integridade com assinaturas, mas **não criptografa** as consultas. Para privacidade existem DoT (DNS over TLS) e DoH (DNS over HTTPS).
- **CNAME aponta para outro nome**, não para um IP, e não pode coexistir com outros registros no mesmo nome (por isso não se usa CNAME no apex `exemplo.com`).
- **MX é e-mail; PTR é reverso.** Um diz quem recebe as mensagens do domínio; o outro traduz IP em nome.

Quase todo serviço de rede depende de DNS, desde abrir um site até achar os Domain Controllers do Active Directory pelos registros SRV. Quando o DNS quebra, parece que "tudo parou", mesmo que o problema seja só a resolução de nomes.

## Teste seu entendimento

<details>
<summary>O root sabe o IP de <code>www.exemplo.com</code>?</summary>
<p>Não. Ele só sabe quais servidores respondem pelo <code>.com</code>. Cada nível devolve uma referência para o nível de baixo, até chegar ao autoritativo da zona.</p>
</details>

<details>
<summary>Você vai trocar o IP de um site amanhã. O registro tem TTL de 86400. O que fazer hoje?</summary>
<p>Baixar o TTL agora (por exemplo, para 300). Os caches vão levar até 24 horas para pegar o TTL novo, então a redução precisa ser feita com pelo menos um TTL antigo de antecedência.</p>
</details>

<details>
<summary><code>dig nome</code> retorna <code>SERVFAIL</code>, mas <code>dig nome +cd</code> retorna o IP. O que isso indica?</summary>
<p>O <code>+cd</code> desliga a validação DNSSEC. Se a resposta aparece assim, a zona provavelmente tem assinaturas inválidas ou expiradas, e o resolver está recusando a resposta por segurança.</p>
</details>
