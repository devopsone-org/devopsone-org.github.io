---
title: "Fundamentos da AWS: nuvem, custos e segurança"
description: "Conceitos de computação em nuvem, infraestrutura global, modelos de preço, TCO, responsabilidade compartilhada e IAM."
date: 2026-10-17
updatedDate: 2026-12-02
related: [cloud/alta-disponibilidade-e-escalabilidade, cloud/iac-com-terraform, cloud/modelos-de-servico-e-multi-cloud]
fontes:
  - { titulo: "AWS: Modelo de responsabilidade compartilhada", url: "https://aws.amazon.com/pt/compliance/shared-responsibility-model/" }
  - { titulo: "AWS IAM: Policy evaluation logic", url: "https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic.html" }
  - { titulo: "AWS: Preços do Amazon EC2", url: "https://aws.amazon.com/pt/ec2/pricing/" }
---

![Camadas animadas da responsabilidade compartilhada na AWS: dados, IAM e acessos, sistema operacional e aplicação no EC2 e a rede da VPC ficam com você; virtualização, hardware e rede global e os data centers ficam com a AWS](./img/aws-responsabilidade.gif)

## Em 30 segundos

- A AWS se organiza em **regiões** independentes, cada uma com várias **zonas de disponibilidade** (AZs). Alta disponibilidade começa por espalhar recursos entre AZs.
- O custo depende do modelo de compra (sob demanda, reservado, spot), do serviço, da região e da **transferência de dados**, que é a linha que mais surpreende na fatura.
- Na **responsabilidade compartilhada**, a AWS protege a infraestrutura; dados, acessos e configuração são seus. O **IAM** nega tudo por padrão e só libera o que uma política permite.

## Computação em nuvem

Modelo de entrega de serviços de TI sob demanda (servidores, armazenamento, bancos de dados) acessados pela internet, no lugar de infraestrutura física própria.

- **Sob demanda e pay-as-you-go:** paga-se pelo que se usa.
- **Escalabilidade e elasticidade:** aumentar ou reduzir recursos conforme a demanda.
- **Alta disponibilidade:** redundância evita falhas.
- **Automação:** provisionamento por código e ferramentas de orquestração.

A migração envolve negócio, pessoas, governança e operações, não só tecnologia: é o que o **AWS Cloud Adoption Framework (CAF)** organiza em seis perspectivas.

## Infraestrutura global

- **Região:** área geográfica ampla (São Paulo, Norte da Virgínia, Frankfurt), isolada fisicamente das outras. Dá tolerância a falhas e controle de compliance.
- **Zona de disponibilidade (AZ):** data center independente dentro de uma região, ligado às outras AZs por rede de alta velocidade e baixa latência.
- **Pontos de presença:** camada de borda que aproxima conteúdo do usuário.

Distribuir recursos entre AZs é o que viabiliza a alta disponibilidade. Considere ainda que **o preço varia entre regiões**.

## Custos

### Modelos de preço (EC2)

| Modelo       | Como funciona                                          |
| :----------- | :----------------------------------------------------- |
| Sob demanda  | Por hora ou segundo, sem compromisso                   |
| Reservadas   | Desconto por compromisso de 1 ou 3 anos                |
| Spot         | Capacidade ociosa com preço reduzido, para cargas flexíveis |

O custo também depende do **tipo de serviço** (EC2, S3, RDS), da **região** e da **transferência de dados**. Para estimar, use a AWS Pricing Calculator.

### TCO

O **Custo Total de Propriedade** compara o custo local com o da nuvem. Do lado local entram hardware, software (licenças e suporte), mão de obra e energia/refrigeração do data center. Na nuvem ganha-se menos infraestrutura física, pagamento sob demanda sem superprovisionamento e elasticidade.

### Governança de custo

**AWS Organizations** agrupa várias contas com faturamento consolidado e SCPs; **Budgets** e **Cost Explorer** ajudam a acompanhar e otimizar os gastos. Dimensionar bem os recursos (planejamento de capacidade) é o que evita pagar de mais ou faltar capacidade.

## Segurança

### Responsabilidade compartilhada

A segurança é dividida entre o provedor e o cliente:

- **AWS:** segurança *da* nuvem, ou seja, instalações físicas, hardware, rede global e a camada de virtualização.
- **Cliente:** segurança *na* nuvem, ou seja, dados, configuração dos serviços, sistema operacional das instâncias, firewall/Security Groups e gestão de acessos.

### IAM

O **AWS Identity and Access Management** controla quem pode fazer o quê nos recursos:

- **Usuários, grupos e roles:** identidades; roles são assumidas temporariamente (por serviços ou por outras contas) sem credenciais fixas.
- **Políticas:** documentos JSON que permitem ou negam ações sobre recursos.

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["s3:GetObject"],
    "Resource": "arn:aws:s3:::meu-bucket/*"
  }]
}
```

Boas práticas: **menor privilégio**, MFA nas contas privilegiadas e evitar o uso do usuário root no dia a dia.

### Na prática: a política acima, testada

Para testar sem conta real, o laboratório usa o [moto](https://github.com/getmoto/moto), um emulador da API da AWS que também avalia políticas IAM, e o `aws-cli` oficial, os dois em Docker. Um bucket `relatorios-lab` com um arquivo, e um usuário `leitor-relatorios` só com a política de `s3:GetObject` mostrada acima:

```console
$ aws iam put-user-policy --user-name leitor-relatorios --policy-name ler-relatorios \
    --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject"],"Resource":"arn:aws:s3:::relatorios-lab/*"}]}'
```

Agora com as chaves do `leitor-relatorios`:

```console
$ aws sts get-caller-identity --query Arn --output text
arn:aws:iam::123456789012:user/leitor-relatorios

$ aws s3 cp s3://relatorios-lab/2026/novembro.txt -
receita: 42

$ aws s3api list-objects-v2 --bucket relatorios-lab
An error occurred (AccessDenied) when calling the ListObjectsV2 operation: Access Denied

$ aws s3 rm s3://relatorios-lab/2026/novembro.txt
delete failed: s3://relatorios-lab/2026/novembro.txt An error occurred (AccessDenied) when calling the DeleteObject operation: Access Denied

$ aws iam list-users
An error occurred (AccessDenied) when calling the ListUsers operation: User: arn:aws:iam::123456789012:user/leitor-relatorios is not authorized to perform: iam:ListUsers
```

Ler um arquivo conhecido funciona; listar, apagar e qualquer outra coisa, não. A listagem é o detalhe que mais confunde: `s3:ListBucket` vale para o **bucket** (`arn:aws:s3:::relatorios-lab`), e não para os objetos (`relatorios-lab/*`). Para liberar a listagem, é preciso um segundo statement com o ARN do bucket.

Na AWS real, o **IAM Policy Simulator** e o `aws iam simulate-principal-policy` fazem esse mesmo teste sem executar a ação.

## Por que isso importa para DevOps

Entender regiões/AZs guia a arquitetura de alta disponibilidade; os modelos de preço guiam o custo; e IAM e responsabilidade compartilhada definem o que a sua equipe precisa proteger. Combine com [[alta-disponibilidade-e-escalabilidade|alta disponibilidade e escalabilidade]] e [[iac-com-terraform|IaC com Terraform]] para provisionar tudo de forma reprodutível.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| `AccessDenied` em `ListObjectsV2` com `s3:*` liberado em `bucket/*` | `ListBucket` exige o ARN do bucket, sem `/*` | o `Resource` de cada statement |
| fatura alta sem aumento de uso | transferência de dados entre AZs, regiões ou para a internet, ou NAT Gateway | Cost Explorer agrupado por *usage type* |
| instância spot sumiu | a AWS recuperou a capacidade (aviso de 2 minutos) | eventos da instância; use spot só em carga tolerante a interrupção |
| chave de acesso vazada no Git | credencial fixa de usuário IAM | prefira roles e credenciais temporárias; rotacione e revogue a chave |
| serviço caiu junto com uma AZ | tudo numa zona só | distribuição dos recursos por AZ |

## Teste seu entendimento

<details>
<summary>Um bucket S3 ficou público por engano. De quem é a responsabilidade?</summary>
<p>Do cliente. Configuração de acesso aos dados fica do lado "na nuvem" da responsabilidade compartilhada. A AWS protege a infraestrutura que guarda o bucket, não as permissões que você define.</p>
</details>

<details>
<summary>A política permite <code>s3:GetObject</code> em <code>relatorios-lab/*</code>. Por que listar o bucket falha?</summary>
<p>Porque listar é <code>s3:ListBucket</code>, uma ação sobre o bucket, com ARN <code>arn:aws:s3:::relatorios-lab</code>. Além de não estar na política, o recurso <code>/*</code> só cobre objetos.</p>
</details>

<details>
<summary>Quando usar instâncias spot?</summary>
<p>Em cargas que aguentam interrupção: jobs de CI, processamento em lote, nós extras de um cluster. A AWS pode recuperar a capacidade com dois minutos de aviso, então nada que dependa de uma instância específica.</p>
</details>
