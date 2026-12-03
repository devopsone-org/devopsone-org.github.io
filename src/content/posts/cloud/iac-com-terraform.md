---
title: "Infraestrutura como Código com Terraform"
description: "Como provisionar e versionar infraestrutura de nuvem de forma declarativa e reprodutível."
date: 2026-09-27
updatedDate: 2026-12-02
related: [cloud/ansible-automacao-e-configuration-management, cloud/modelos-de-servico-e-multi-cloud, ci-cd/integracao-entrega-e-implantacao-continuas]
fontes:
  - { titulo: "HashiCorp: What is Terraform?", url: "https://developer.hashicorp.com/terraform/intro" }
  - { titulo: "HashiCorp: Terraform state", url: "https://developer.hashicorp.com/terraform/language/state" }
  - { titulo: "Gruntwork (Medium): Why we use Terraform and not Chef, Puppet, Ansible, SaltStack, or CloudFormation", url: "https://blog.gruntwork.io/why-we-use-terraform-and-not-chef-puppet-ansible-saltstack-or-cloudformation-7989dad2865c" }
---

![Terminal animado com o fluxo do Terraform: init prepara o diretório, plan mostra 1 recurso a criar, apply cria e grava o state; depois de mudar um atributo no código, o plan avisa que o recurso será destruído e recriado](./img/terraform-plan-apply.gif)

## Em 30 segundos

- O Terraform descreve a infraestrutura desejada em código e calcula a diferença entre esse código e o que existe de fato, registrado no **state**.
- O `plan` é o momento de revisar. Uma linha `must be replaced` significa que o recurso vai ser **destruído e recriado**, e isso pode ser um banco de dados.
- O state é o arquivo mais sensível do projeto: fica num backend remoto, com lock e criptografia, nunca no Git.

## Por que IaC

Provisionar recursos pelo console da nuvem não deixa rastro auditável, não se reproduz e não escala entre ambientes (dev, staging, prod). Com **Terraform**, a infraestrutura vira um arquivo versionado: muda por pull request, tem revisão, histórico e rollback pelo Git.

```hcl
# main.tf
terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = "us-east-1"
}

resource "aws_instance" "app" {
  ami           = "ami-0abcdef1234567890"
  instance_type = "t3.micro"

  tags = {
    Name = "app-server"
    Env  = "production"
  }
}
```

O código é **declarativo**: você diz o que quer ter (uma instância `t3.micro` com essas tags), e o Terraform decide se precisa criar, alterar ou não fazer nada.

## Código, state e realidade

O Terraform trabalha com três versões da infraestrutura:

| | O que é | Onde fica |
|---|---|---|
| **Código** | o que você quer | arquivos `.tf` no Git |
| **State** | o que o Terraform acha que existe, com os IDs reais | `terraform.tfstate`, de preferência num backend remoto |
| **Realidade** | o que existe de fato na nuvem | a API do provedor |

O `plan` atualiza o state com a realidade (o *refresh*) e compara com o código. A diferença é o plano. Quando alguém muda um recurso pelo console, a realidade se afasta do state: isso é **drift**, e o próximo `plan` tenta desfazer a mudança manual.

## Fluxo básico

```bash
terraform init               # baixa providers e configura o backend
terraform plan -out=tfplan   # calcula e salva o plano
terraform apply tfplan       # aplica exatamente o plano revisado
terraform destroy            # remove tudo que este state gerencia
```

Salvar o plano com `-out` e aplicar o arquivo garante que o que foi revisado é o que será executado. Sem isso, o `apply` calcula um plano novo, que pode ter mudado desde a revisão.

## Estado remoto e locking

Guardar o `.tfstate` localmente não funciona em equipe: dois engenheiros aplicando ao mesmo tempo corrompem o estado, e o arquivo some junto com o notebook de quem rodou. Um **backend remoto** resolve as duas coisas.

```hcl
terraform {
  backend "s3" {
    bucket       = "minha-empresa-tfstate"
    key          = "app/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }
}
```

O `use_lockfile` (Terraform 1.10 em diante) faz o lock com um arquivo no próprio bucket. Antes era preciso uma tabela no DynamoDB (`dynamodb_table`), opção que hoje está **depreciada**. Ative o versionamento no bucket: é o que permite recuperar um state corrompido.

O state guarda atributos dos recursos em texto, inclusive senhas de banco geradas pelo Terraform. Por isso ele nunca vai para o repositório, e o acesso ao bucket deve ser tão restrito quanto o acesso à conta.

## Módulos para reuso

```hcl
module "vpc" {
  source     = "./modules/vpc"
  cidr_block = "10.0.0.0/16"
  env        = "production"
}
```

Módulos evitam duplicar a mesma definição de VPC, cluster ou banco entre ambientes. Cada ambiente passa variáveis diferentes para o mesmo módulo, e cada um tem o **próprio state**: um erro em dev não toca produção.

## Na prática: plan, apply e drift sem conta na nuvem

O provider `local` cria arquivos na máquina, o que basta para ver o ciclo inteiro sem gastar nada:

```hcl
# main.tf
terraform {
  required_providers {
    local = {
      source  = "hashicorp/local"
      version = "~> 2.5"
    }
  }
}

variable "ambiente" {
  type    = string
  default = "dev"
}

resource "local_file" "config" {
  filename = "${path.module}/app-${var.ambiente}.conf"
  content  = "ambiente=${var.ambiente}\nreplicas=2\n"
}

output "arquivo" {
  value = local_file.config.filename
}
```

```console
$ terraform init
Terraform has been successfully initialized!

$ terraform plan
  # local_file.config will be created
  + resource "local_file" "config" {
...
Plan: 1 to add, 0 to change, 0 to destroy.

$ terraform apply -auto-approve
Apply complete! Resources: 1 added, 0 changed, 0 destroyed.

Outputs:

arquivo = "./app-dev.conf"
```

Agora mude `replicas=2` para `replicas=3` no código e rode o plan de novo:

```console
$ terraform plan
  # local_file.config must be replaced
-/+ resource "local_file" "config" {
      ~ content = <<-EOT # forces replacement
...
Plan: 1 to add, 0 to change, 1 to destroy.
```

O `# forces replacement` aponta qual atributo obriga a recriação. Num arquivo, tanto faz. Num `aws_db_instance`, mudar um atributo assim apaga o banco. Para impedir isso em recursos críticos, use `lifecycle { prevent_destroy = true }`.

Por fim, o drift. Aplique a mudança, edite o arquivo à mão e peça só a comparação com a realidade:

```console
$ echo "replicas=10" >> app-dev.conf
$ terraform plan -refresh-only
Note: Objects have changed outside of Terraform
  # local_file.config has been deleted
```

O provider `local` identifica o arquivo pelo conteúdo, então uma edição manual aparece como "deleted". Em provedores de nuvem, a mensagem mostra o atributo alterado. Um `plan` normal, em seguida, propõe recriar o arquivo como o código manda. Para limpar: `terraform destroy -auto-approve`.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `Error acquiring the state lock` | outro apply em andamento, ou um que morreu no meio | veja quem tem o lock; só use `force-unlock` com certeza |
| plan quer recriar um recurso que ninguém mudou | atributo imutável alterado, às vezes por um upgrade de provider | procure `forces replacement` no plan |
| plan quer desfazer algo feito no console | drift: mudança manual fora do Terraform | `terraform plan -refresh-only` |
| recurso existe na nuvem, mas o Terraform quer criar | foi criado fora do Terraform e não está no state | traga com um bloco `import` |
| renomeou o recurso e o plan quer destruir e criar | o endereço mudou no state | bloco `moved { from = ... to = ... }` |
| senha do banco visível para quem lê o state | state guarda atributos sensíveis em texto | restrinja o bucket e criptografe |

> Rodar `terraform apply` sem revisar o `plan` é a causa mais comum de incidente com Terraform em produção. Trate o `plan` como um pull request de infraestrutura: no CI, ele roda no PR e o resultado fica visível para quem revisa; o `apply` roda depois do merge.

## Teste seu entendimento

<details>
<summary>Alguém aumentou o tamanho de uma instância pelo console. O que acontece no próximo <code>terraform apply</code>?</summary>
<p>O Terraform detecta o drift e volta a instância ao tamanho definido no código. Se a mudança manual era a correta, ela precisa ir para o código; caso contrário, será desfeita.</p>
</details>

<details>
<summary>Qual a diferença entre <code>Plan: 0 to add, 1 to change</code> e <code>1 to add, 1 to destroy</code> para o mesmo recurso?</summary>
<p>O primeiro altera o recurso no lugar. O segundo destrói e cria um novo, porque algum atributo não pode ser mudado depois da criação. Para um banco ou um volume, o segundo significa perder os dados.</p>
</details>

<details>
<summary>Por que não versionar o <code>terraform.tfstate</code> no Git, se ele é tão importante?</summary>
<p>Porque o Git não tem lock (dois applies simultâneos geram conflito e estado corrompido) e porque o state contém segredos em texto. O lugar dele é um backend remoto com lock, criptografia e versionamento.</p>
</details>
