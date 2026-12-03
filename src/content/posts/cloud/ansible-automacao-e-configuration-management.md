---
title: "Ansible: automação e configuration management"
description: "Como manter centenas de servidores em estado consistente sem executar comandos manuais um por um."
date: 2026-09-27
updatedDate: 2026-12-02
related: [cloud/iac-com-terraform]
fontes:
  - { titulo: "Red Hat: Ansible, o que você precisa saber", url: "https://www.redhat.com/pt-br/topics/automation/learning-ansible-tutorial" }
  - { titulo: "Ansible Docs: Getting started", url: "https://docs.ansible.com/ansible/latest/getting_started/index.html" }
  - { titulo: "DigitalOcean: How to Use Ansible, a reference guide", url: "https://www.digitalocean.com/community/cheatsheets/how-to-use-ansible-cheat-sheet-guide" }
---

![Terminal animado com três execuções do mesmo playbook: a primeira altera o template e dispara o handler, com changed=3; a segunda termina com changed=0; a terceira, em modo check com diff depois de uma edição manual, mostra workers=16 voltando para workers=4](./img/ansible-idempotencia.gif)

## Em 30 segundos

- O Ansible descreve **o estado desejado** dos servidores (pacote instalado, arquivo com tal conteúdo, serviço ativo) e conecta via SSH para chegar lá. Não precisa de agente nos hosts.
- Módulos bem usados são **idempotentes**: rodar o playbook de novo não muda nada se o servidor já está certo. `changed=0` na segunda execução é o sinal de um playbook saudável.
- `--check --diff` mostra o que mudaria, sem mudar. É a forma mais simples de detectar drift, a diferença entre o que está no Git e o que está no servidor.

## O problema que o Ansible resolve

Configurar 100 servidores à mão gera inconsistência, erro humano e um custo que cresce junto com o ambiente. **Configuration management** é manter essas configurações definidas em código, versionadas e aplicadas da mesma forma em todo lugar.

## Arquitetura básica

- **Control node**: a máquina de onde a automação é executada (seu notebook, um runner de CI, o AWX).
- **Managed nodes**: os hosts alvo. Precisam de SSH e Python, e nada mais.
- **Inventory**: lista (ou fonte dinâmica, como a API da AWS) dos hosts, agrupados logicamente.

```ini
[web]
web01
web02

[db]
db01
```

## Playbook, play, task e módulo

```yaml
# site.yml
- name: Configurar a aplicação
  hosts: web
  vars:
    app_porta: 8080
    app_workers: 4
  tasks:
    - name: Arquivo de configuração a partir do template
      ansible.builtin.template:
        src: app.conf.j2
        dest: /etc/app/app.conf
        mode: "0644"
      notify: Reiniciar a aplicação

    - name: Usuário de serviço
      ansible.builtin.user:
        name: app
        system: true
        shell: /usr/sbin/nologin

  handlers:
    - name: Reiniciar a aplicação
      ansible.builtin.service:
        name: app
        state: restarted
```

| Conceito | O que é |
|---|---|
| Playbook | arquivo YAML com um ou mais plays |
| Play | liga um grupo de hosts a uma lista de tasks |
| Task | uma chamada de módulo com parâmetros |
| Módulo | a unidade que faz o trabalho: `template`, `user`, `apt`, `service`, `lineinfile` |
| Handler | task que só roda se alguma outra a notificou **e** mudou algo |
| Template | arquivo Jinja2 preenchido com variáveis (`porta={{ app_porta }}`) |

## Na prática: idempotência e drift

Um playbook com três tasks (diretório, template e uma linha num arquivo) rodando contra `localhost`, com Ansible 2.16. Primeira execução:

```console
$ ansible-playbook -i inventory.ini site.yml
TASK [Diretório de configuração] ***********************************************
changed: [localhost]
TASK [Arquivo de configuração a partir do template] ****************************
changed: [localhost]
TASK [Usuário de serviço no arquivo de usuários] *******************************
changed: [localhost]
RUNNING HANDLER [Reiniciar a aplicação] ****************************************
ok: [localhost] => {
    "msg": "aplicação reiniciada (o handler só roda se o template mudou)"
}
PLAY RECAP *********************************************************************
localhost                  : ok=5    changed=3    unreachable=0    failed=0    skipped=0
```

Segunda execução, sem mudar nada:

```console
$ ansible-playbook -i inventory.ini site.yml
...
PLAY RECAP *********************************************************************
localhost                  : ok=4    changed=0    unreachable=0    failed=0    skipped=0
```

Nenhuma mudança, e o handler não rodou: a aplicação não foi reiniciada à toa. Agora alguém edita o arquivo direto no servidor, trocando `workers=4` por `workers=16`. O modo check aponta a diferença sem alterar nada:

```console
$ ansible-playbook -i inventory.ini site.yml --check --diff
TASK [Arquivo de configuração a partir do template] ****************************
@@ -1,4 +1,4 @@
 # gerado pelo Ansible, não edite à mão
 porta=8080
-workers=16
+workers=4
 ambiente=producao
changed: [localhost]
```

Rodando sem `--check`, o arquivo volta ao que está no Git e o handler é notificado.

### O jeito errado: shell para tudo

A mesma linha de usuário adicionada com `shell` em vez de `lineinfile`:

```yaml
    - name: Adicionar usuário com shell
      ansible.builtin.shell: echo "app:x:1500:..." >> /srv/etc/usuarios
```

```console
$ ansible-playbook -i inventory.ini shell.yml   # duas vezes
localhost                  : ok=2    changed=1    unreachable=0    failed=0
localhost                  : ok=2    changed=1    unreachable=0    failed=0
$ grep -c app:x /srv/etc/usuarios
3
```

`changed=1` em toda execução e uma linha nova a cada rodada: três cópias, a do `lineinfile` e mais duas do `shell`. O `shell` não sabe qual é o estado desejado, só executa. Quando não houver módulo, use `creates:`, `removes:` ou `changed_when:` para dizer ao Ansible quando algo de fato mudou.

## Organização e reuso

- **Roles**: agrupam tasks, templates, handlers e variáveis de um componente (`roles/nginx/`), reaproveitáveis entre projetos.
- **Variáveis por grupo e host**: `group_vars/web.yml`, `host_vars/web01.yml`. Evitam `if` espalhado nas tasks.
- **Vault**: `ansible-vault encrypt` criptografa arquivos de variáveis sensíveis no repositório. Melhor ainda é buscar o segredo num cofre (HashiCorp Vault, AWS Secrets Manager) em tempo de execução.
- **Lint e teste**: `ansible-lint` no CI e Molecule para testar roles em containers antes de chegar num servidor.

Terraform e Ansible se complementam: o [[iac-com-terraform|Terraform]] cria a infraestrutura (a VM passa a existir) e o Ansible configura o que roda dentro dela.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `changed` em toda execução | task com `shell`/`command` sem `changed_when`, ou template com data/hora | rode duas vezes e veja qual task muda |
| `UNREACHABLE! ... Permission denied (publickey)` | chave SSH ou usuário errado no inventory | `ansible web -m ping` |
| `Missing sudo password` | task com `become: true` e sudo exigindo senha | `--ask-become-pass` ou sudoers para o usuário de automação |
| handler não rodou | a task que notifica não mudou nada, ou o playbook falhou antes do fim | `--force-handlers` e o `changed` da task |
| servidor diferente do Git | edição manual (drift) | `--check --diff` agendado no CI |

## Teste seu entendimento

<details>
<summary>O que significa <code>changed=0</code> na segunda execução de um playbook?</summary>
<p>Que o servidor já estava no estado descrito e nenhuma task precisou agir. É o comportamento esperado de um playbook idempotente, e por isso seguro de rodar quantas vezes for preciso.</p>
</details>

<details>
<summary>Por que o handler não rodou na segunda execução?</summary>
<p>Handlers só executam se a task que os notifica reportar <code>changed</code>. Como o template não mudou, a aplicação não foi reiniciada.</p>
</details>

<details>
<summary>Como descobrir se alguém alterou um servidor à mão sem mexer em nada?</summary>
<p>Com <code>ansible-playbook --check --diff</code>. O modo check simula a execução e o diff mostra a diferença entre o arquivo atual e o que o playbook geraria.</p>
</details>
