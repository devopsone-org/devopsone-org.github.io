---
title: "SSH, FTP, SFTP e FTPS"
description: "Diferenças entre SSH, FTP, SFTP e FTPS, e quais deles protegem os dados em trânsito."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/tcp-x-udp]
related: [redes/vpn-redes-privadas-virtuais, linux/selinux-apparmor-e-hardening]
fontes:
  - { titulo: "SSH Academy: What is SSH?", url: "https://www.ssh.com/academy/ssh" }
  - { titulo: "Mozilla: OpenSSH security guidelines", url: "https://infosec.mozilla.org/guidelines/openssh" }
  - { titulo: "OpenSSH 9.0 release notes (scp sobre SFTP)", url: "https://www.openssh.com/txt/release-9.0" }
---

![Comparação animada entre SSH, FTP, SFTP e FTPS: a senha trafega cifrada em SSH, SFTP e FTPS e em texto claro no FTP; SSH e SFTP usam a porta 22 e uma porta só no firewall, FTP e FTPS usam a 21 ou 990 e várias portas de dados; SFTP é baseado em SSH e FTPS em FTP](./img/ssh-ftp-sftp-ftps.gif)

## Em 30 segundos

- **SSH** dá shell remoto cifrado e autenticado, na porta TCP 22. **SFTP** é transferência de arquivos **dentro** de uma sessão SSH, na mesma porta.
- **FTP** manda usuário, senha e arquivos em texto claro, e usa conexões separadas para controle e dados. **FTPS** é o FTP envolto em TLS.
- Para automação, o caminho é SSH com **chave**, não senha. A chave privada fica com quem conecta; o servidor só guarda a pública.

## SSH

Shell remoto, execução de comandos, cópia de arquivos (`scp`, `sftp`, `rsync`) e túneis (`-L`, `-R`, `-D`), tudo sobre uma conexão TCP cifrada.

Na primeira conexão, o cliente recebe a **chave do servidor** e a guarda em `~/.ssh/known_hosts`. Nas seguintes, compara: se mudou, avisa, porque pode ser um ataque *man-in-the-middle* (ou só um servidor reinstalado). Depois o **usuário** se autentica, por senha ou por chave.

## FTP

Protocolo clássico de arquivos, sem criptografia. Usa duas conexões:

- **controle**: TCP 21, onde trafegam comandos como `USER`, `PASS` e `RETR`;
- **dados**: uma conexão nova por transferência ou listagem.

```
FTP ativo:   cliente abre o controle → servidor abre a conexão de dados de volta ao cliente (da porta 20)
FTP passivo: cliente abre as duas conexões, numa porta que o servidor informa
```

O modo ativo quebra atrás de NAT e firewall, porque o servidor tenta abrir conexão para o cliente. O passivo exige que o firewall do servidor libere uma faixa de portas de dados.

## SFTP, FTPS e SCP

> **SFTP não é "FTP com S"**. É outro protocolo, um subsistema do SSH, sem nada do FTP.

- **SFTP**: arquivos sobre SSH. Uma porta só, a mesma autenticação do SSH (chaves inclusive), e operações completas: listar, renomear, apagar, retomar transferências.
- **FTPS**: FTP com TLS, em modo explícito (começa na 21 e sobe para TLS com `AUTH TLS`) ou implícito (TLS direto, na 990). Herda as múltiplas conexões do FTP, agora cifradas, o que dificulta ainda mais firewalls que precisariam ler o canal de controle para abrir as portas de dados.
- **SCP**: cópia simples sobre SSH. O OpenSSH 9 passou a usar o protocolo SFTP por baixo do comando `scp`.

**Telnet**, na porta 23, é o antecessor do SSH e tem o mesmo problema do FTP: tudo em texto claro.

## Na prática: o que passa pela rede

Num laboratório com namespaces de rede do Linux, um cliente `pc` acessa o servidor `srv` (203.0.113.10) através de um roteador, e o tráfego é capturado no roteador com `tcpdump`. Primeiro, FTP:

```console
$ ftpget -u dev -p Senha-Do-Lab-123 203.0.113.10 /tmp/v.txt vendas.txt
ftpget: unexpected server response to PASS: 530 Login failed
```

O servidor recusou o login. Mesmo assim, na captura:

```console
$ tcpdump -r ftp.pcap -A | grep -E "USER|PASS|^2|^3|^5"
220 Operation successful
USER dev
331 Specify password
PASS Senha-Do-Lab-123
530 Login failed
```

A senha passou inteira pela rede, legível por qualquer um no caminho, **mesmo numa tentativa que falhou**. Agora SSH, com uma chave ed25519:

```console
$ ssh-keygen -t ed25519 -N "" -C "pc@lab" -f ~/.ssh/id_ed25519
The key fingerprint is:
SHA256:n8LK+Tp6g1hFx6zeX8+zKR7qDB7PvJwIDTbrptgewT0 pc@lab
$ # a chave pública vai para ~/.ssh/authorized_keys do usuário no servidor
$ ssh dev@203.0.113.10 'echo conectado como $(whoami)'
Warning: Permanently added '203.0.113.10' (ED25519) to the list of known hosts.
conectado como dev
$ echo "get vendas.txt /tmp/vendas-sftp.txt" | sftp -b - dev@203.0.113.10
sftp> get vendas.txt /tmp/vendas-sftp.txt
$ cat /tmp/vendas-sftp.txt
relatorio de vendas
```

E a captura dessas duas sessões:

```console
$ tcpdump -r ssh.pcap -A | grep -oE "SSH-2.0-[A-Za-z0-9_.]+" | sort -u
SSH-2.0-OpenSSH_9.7
$ tcpdump -r ssh.pcap -A | grep -cE "Senha|vendas|relatorio|conectado"
0
```

A única coisa legível é o banner de versão, trocado antes da criptografia começar. Nenhum comando, nome de arquivo ou conteúdo aparece.

## Boas práticas de SSH

- Autenticação por chave e `PasswordAuthentication no` no `sshd_config`. Chaves ed25519 são curtas e rápidas.
- `PermitRootLogin no` (ou `prohibit-password`) e `sudo` para elevar.
- Chave com passphrase para pessoas; para automação, chave dedicada por sistema, com restrições no `authorized_keys` (`from=`, `command=`).
- Em frota grande, certificados SSH ou um bastion com SSO evitam espalhar chaves públicas servidor por servidor.
- Confira o fingerprint na primeira conexão em vez de aceitar no automático.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Permission denied (publickey)` | chave não está no `authorized_keys`, ou permissões frouxas em `~/.ssh` | `ssh -v` e `chmod 700 ~/.ssh; chmod 600 ~/.ssh/authorized_keys` |
| `REMOTE HOST IDENTIFICATION HAS CHANGED` | servidor reinstalado, ou interceptação | confirme o fingerprint por outro canal antes de `ssh-keygen -R` |
| FTP conecta e a listagem trava | modo ativo atrás de NAT, ou portas passivas bloqueadas | mude para passivo e libere a faixa de portas no firewall |
| SFTP funciona e o `scp` de um script antigo falha | diferenças do `scp` sobre SFTP no OpenSSH 9 | `scp -O` (protocolo legado) ou migre para `sftp`/`rsync` |
| conexão SSH demora segundos para abrir | DNS reverso no servidor | `UseDNS no` no `sshd_config` |

## Teste seu entendimento

<details>
<summary>Qual a diferença entre SFTP e FTPS?</summary>
<p>SFTP é um subsistema do SSH, na porta 22, sem relação com o FTP. FTPS é o protocolo FTP envolvido em TLS, com as mesmas conexões separadas de controle e dados.</p>
</details>

<details>
<summary>No laboratório, o login FTP falhou. A senha ficou protegida?</summary>
<p>Não. O comando <code>PASS</code> já tinha atravessado a rede em texto claro antes de o servidor responder 530. Qualquer captura no caminho mostra a senha.</p>
</details>

<details>
<summary>Por que o SSH avisa na primeira conexão e grava algo em <code>known_hosts</code>?</summary>
<p>Para guardar a chave pública do servidor. Nas próximas conexões, ele compara; se a chave mudar, pode ser alguém se passando pelo servidor, e o cliente bloqueia a conexão.</p>
</details>
