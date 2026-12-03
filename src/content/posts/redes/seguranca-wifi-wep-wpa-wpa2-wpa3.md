---
title: "Segurança Wi-Fi: WEP, WPA, WPA2 e WPA3"
description: "A evolução de WEP, WPA, WPA2 e WPA3, e por que o WEP não deve mais ser usado."
date: 2026-09-27
updatedDate: 2026-12-02
prerequisites: [redes/wifi-ieee-802-11]
fontes:
  - { titulo: "Wi-Fi Alliance: Security", url: "https://www.wi-fi.org/discover-wi-fi/security" }
  - { titulo: "Wikipedia: Wi-Fi Protected Access", url: "https://en.wikipedia.org/wiki/Wi-Fi_Protected_Access" }
  - { titulo: "hashcat wiki: Cracking WPA/WPA2", url: "https://hashcat.net/wiki/doku.php?id=cracking_wpawpa2" }
---

![Comparação animada entre WEP, WPA, WPA2 e WPA3: cifra RC4, RC4 com TKIP, AES-CCMP e AES-CCMP; autenticação personal por chave fixa, PSK, PSK e SAE; ataque offline à senha possível em todos menos no WPA3; status quebrado, legado, aceitável e o atual](./img/wifi-seguranca-geracoes.gif)

## Em 30 segundos

- **WEP** está quebrado há duas décadas e **WPA/TKIP** é legado. O mínimo aceitável é **WPA2 com AES (CCMP)**; o recomendado é **WPA3**.
- No WPA2-Personal, quem captura o handshake de um cliente pode testar senhas **offline**, no próprio computador, sem limite de tentativas. A força da senha decide tudo.
- O **WPA3-Personal** troca o PSK pelo **SAE**, que não permite esse ataque offline. Em empresas, o caminho é o modo **Enterprise** (802.1X), com credencial individual por usuário.

## Para que serve

Conjunto de protocolos e mecanismos que protegem redes Wi-Fi, garantindo confidencialidade, integridade e autenticação, evitando acesso não autorizado e interceptação de dados transmitidos sem fio.

## A evolução

```
WEP (inseguro) → WPA (transição) → WPA2 (sólido) → WPA3 (evolução)
```

- **WEP (Wired Equivalent Privacy)**: mecanismo antigo e vulnerável, usa RC4 em seu desenho clássico, com problemas criptográficos que permitem quebra prática. **WEP = inseguro e obsoleto**, nunca deveria ser usado atualmente.
- **WPA**: criado como solução de transição, fortemente associado ao TKIP em implementações tradicionais. Melhorou a segurança em relação ao WEP, mas também é considerado legado hoje.
- **WPA2**: baseado no IEEE 802.11i, fortemente associado a AES/CCMP. Tornou-se o padrão dominante por muitos anos.
- **WPA3**: geração mais recente, inclui SAE no modo Personal, maior resistência a ataques offline de adivinhação de senha comparado ao PSK tradicional, e requisitos criptográficos aprimorados.

> WPA2 não é sinônimo de TKIP. O WPA2 é associado ao AES/CCMP, embora alguns equipamentos antigos ainda aceitem TKIP por compatibilidade.

## Na prática: de onde vem a chave do WPA2

No WPA2-Personal, a senha digitada não é usada diretamente. Ela passa pelo PBKDF2 (HMAC-SHA1, 4.096 iterações), com o **SSID como sal**, e vira a PSK de 256 bits. O `wpa_passphrase`, do pacote do `wpa_supplicant`, faz essa conta:

```console
$ wpa_passphrase "Escritorio-Lab" "senha-fraca-123"
network={
	ssid="Escritorio-Lab"
	#psk="senha-fraca-123"
	psk=cd1850d168b6119a61838bf630949add352e954d997a8ab53d591f5a8172901c
}
$ wpa_passphrase "Casa-Lab" "senha-fraca-123" | grep psk=
	psk=b49455134d92351e69d3b135ee86187e104f31459fba40bf3265f35457dbb1e1
```

A mesma senha em redes com nomes diferentes gera chaves diferentes: o SSID impede tabelas pré-calculadas genéricas. O mesmo valor sai de uma linha de Python:

```console
>>> hashlib.pbkdf2_hmac("sha1", b"senha-fraca-123", b"Escritorio-Lab", 4096, 32).hex()
'cd1850d168b6119a61838bf630949add352e954d997a8ab53d591f5a8172901c'
```

Essa chave nunca trafega. No **4-way handshake**, cliente e AP provam um ao outro que a conhecem, trocando números aleatórios e um código de verificação (MIC) calculado a partir dela. Quem captura esse handshake tem tudo para um teste offline: para cada senha candidata, calcula a PSK, refaz o MIC e compara. Medindo o custo de cada tentativa no próprio laboratório, com Python e um núcleo de CPU:

```console
tentativas/s (1 núcleo): 459
```

As 4.096 iterações do PBKDF2 existem justamente para deixar cada tentativa cara. Ainda assim, ferramentas como o hashcat numa GPU atual testam da ordem de milhões de senhas por segundo. Na escala de 1 milhão por segundo:

| Senha | Combinações | Tempo para testar todas |
|---|---|---|
| 8 dígitos | 10⁸ | menos de 2 minutos |
| 8 letras minúsculas | 26⁸ ≈ 2 × 10¹¹ | cerca de 2,5 dias |
| 4 palavras aleatórias de um dicionário de 7.776 | 7776⁴ ≈ 3,7 × 10¹⁵ | mais de 100 anos |

E isso supondo força bruta pura; senhas que aparecem em listas vazadas caem em segundos. O WPA3-SAE muda o jogo porque o handshake não deixa nada que permita conferir uma senha offline: cada tentativa exige uma interação nova com o AP, que pode limitar o ritmo.

## Personal x Enterprise

- **Personal**: normalmente destinado a redes menores, usa segredo compartilhado (PSK) ou mecanismo equivalente. WPA2-Personal usa PSK, WPA3-Personal usa SAE.
- **Enterprise**: autenticação individualizada, usa arquitetura 802.1X/EAP, frequentemente associada a um servidor RADIUS.

```
Fluxo Enterprise: Cliente → Access Point/Authenticator → Servidor RADIUS → Decisão de acesso
```

## 802.1X e EAP

- **802.1X**: estrutura de controle de acesso baseado em porta. Participantes conceituais: Supplicant (cliente), Authenticator (switch/AP), Authentication Server (normalmente RADIUS).
- **EAP (Extensible Authentication Protocol)**: framework para diferentes métodos de autenticação. EAP não é, sozinho, um único algoritmo específico.

Macete: **Cliente pede → AP controla → RADIUS autentica**.

## Outros pontos importantes

- **PMF (Protected Management Frames)**: proteção de determinados quadros de gerenciamento, associada à evolução da segurança Wi-Fi.
- **Rede aberta**: ausência de autenticação tradicional não significa necessariamente que não possa existir criptografia em tecnologias mais modernas. Evite simplificações absolutas sobre "rede aberta = sem proteção alguma" sem checar o contexto específico.
- **WPS**: mecanismo de simplificação de associação; algumas modalidades históricas (especialmente PIN) apresentaram riscos. Conveniência não substitui segurança.

Mesmo com WPA3, senha fraca continua sendo problema. A força da senha importa independente do protocolo.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| dispositivo antigo não conecta depois de ativar WPA3 | cliente sem suporte a SAE ou a PMF | use o modo de transição WPA2/WPA3 até trocar o dispositivo |
| rede lenta, com velocidade limitada a 54 Mbit/s | TKIP habilitado: 802.11n e posteriores não usam taxas altas com TKIP | configuração de segurança do AP; deixe só AES/CCMP |
| senha da rede circula entre visitantes e ex-funcionários | PSK compartilhada para todo mundo | migre para Enterprise (802.1X) ou isole visitantes numa rede própria |
| clientes desconectados em massa sem motivo aparente | ataque de desautenticação com quadros de gerência forjados | ative PMF (802.11w); logs do AP |
| ativou WPS e a rede foi invadida | PIN do WPS quebrável por força bruta | desative WPS |

## Teste seu entendimento

<details>
<summary>Por que o SSID entra no cálculo da PSK do WPA2?</summary>
<p>Funciona como sal: a mesma senha gera chaves diferentes em redes com nomes diferentes, como mostrou o laboratório. Isso impede usar uma única tabela pré-calculada contra todas as redes; só redes com nomes muito comuns ficam expostas a tabelas prontas.</p>
</details>

<details>
<summary>O que um atacante precisa para tentar descobrir a senha de uma rede WPA2-Personal?</summary>
<p>Capturar um handshake de um cliente se conectando (ou forçar uma reconexão). Daí em diante o ataque é offline, no computador dele, e a única defesa é a senha ser longa e imprevisível.</p>
</details>

<details>
<summary>Qual a vantagem do modo Enterprise sobre uma senha forte compartilhada?</summary>
<p>Cada usuário tem a própria credencial, validada por um servidor RADIUS. Dá para revogar o acesso de uma pessoa sem trocar a senha de todos, e cada sessão recebe chaves próprias.</p>
</details>
