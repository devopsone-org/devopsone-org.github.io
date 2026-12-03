---
title: "IaaS, PaaS, SaaS e a estratégia multi-cloud"
description: "O que muda de responsabilidade em cada modelo de serviço em nuvem e quando considerar múltiplos provedores."
date: 2026-09-27
updatedDate: 2026-12-02
related: [cloud/fundamentos-aws-nuvem-custos-e-seguranca, cloud/iac-com-terraform]
fontes:
  - { titulo: "Red Hat: IaaS, PaaS e SaaS", url: "https://www.redhat.com/pt-br/topics/cloud-computing/iaas-vs-paas-vs-saas" }
  - { titulo: "NIST SP 800-145: The NIST Definition of Cloud Computing", url: "https://csrc.nist.gov/pubs/sp/800/145/final" }
  - { titulo: "Cloudflare: O que é multicloud?", url: "https://www.cloudflare.com/pt-br/learning/cloud/what-is-multicloud/" }
---

![Comparação animada entre on-premise, IaaS, PaaS e SaaS: hardware passa para o provedor a partir do IaaS; sistema operacional, runtime e escala passam no PaaS; o código passa só no SaaS; dados e IAM continuam com você em todos os modelos](./img/modelos-servico.gif)

## Em 30 segundos

- **IaaS** entrega máquinas; **PaaS** entrega um lugar para rodar seu código; **SaaS** entrega o software pronto. Quanto mais alto, menos você opera e menos você controla.
- Em todos os modelos, **dados e acessos continuam sendo seus**. Nenhum contrato de nuvem cobre um usuário com senha fraca ou um bucket aberto.
- **Multi-cloud** traz poder de negociação e atende a regulação, mas duplica conhecimento e automação. Raramente é a forma mais barata de ganhar resiliência.

## Modelos de serviço e responsabilidade compartilhada

```
                On-premise   IaaS       PaaS       SaaS
Aplicação          Você       Você       Você      Provedor
Dados              Você       Você       Você      Você*
Runtime            Você       Você      Provedor   Provedor
Middleware         Você       Você      Provedor   Provedor
SO                 Você       Você      Provedor   Provedor
Virtualização      Você     Provedor    Provedor   Provedor
Servidores/Rede    Você     Provedor    Provedor   Provedor

* no SaaS o provedor guarda os dados, mas quem acessa e o que é compartilhado continua com você
```

| Modelo | Exemplos | Você entrega | Você opera |
|---|---|---|---|
| IaaS | EC2, Compute Engine, Azure VMs | uma imagem ou um script de configuração | SO, patches, runtime, escala, backup |
| PaaS | Cloud Run, App Engine, Elastic Beanstalk, Heroku | código ou imagem de container | configuração, variáveis, limites |
| SaaS | Google Workspace, Salesforce, GitHub | nada: só usa | usuários, permissões, dados |

Entre IaaS e PaaS ficam os serviços gerenciados que o dia a dia de DevOps mais usa: Kubernetes gerenciado (EKS, GKE), bancos gerenciados (RDS, Cloud SQL), filas e funções serverless. No EKS, por exemplo, o provedor opera o control plane e você ainda cuida dos nós, das versões e de tudo o que roda no cluster.

## Na prática: de quem é o incidente?

Os mesmos problemas, em modelos diferentes, caem em mãos diferentes. Um exercício útil antes de escolher onde rodar uma aplicação:

| Incidente | IaaS (EC2) | PaaS (Cloud Run) | SaaS |
|---|---|---|---|
| Vulnerabilidade crítica no kernel | você aplica o patch e reinicia | provedor | provedor |
| Pico de tráfego 10× | você ajusta o Auto Scaling | provedor escala, você define o limite máximo | provedor |
| Disco cheio de logs | você | não existe disco persistente para encher | provedor |
| Dependência da aplicação com CVE | você | **você** | provedor |
| Senha fraca de um administrador | **você** | **você** | **você** |
| Dados apagados por engano | você (snapshots) | você (o banco é seu) | você, dentro da retenção que o provedor oferece |

As linhas em negrito são as que sobrevivem a qualquer mudança de modelo. Migrar para PaaS tira do time o trabalho de patch de SO, mas não o da imagem da aplicação, e nenhum modelo tira a gestão de acessos.

## Por que considerar multi-cloud

- **Regulação e soberania de dados**: alguns setores exigem dados em provedores ou regiões específicas.
- **Negociação e lock-in**: depender de um provedor só reduz o poder de barganha.
- **Melhor serviço para cada carga**: BigQuery para analytics, mesmo com o resto em outra nuvem.
- **Resiliência**: sobreviver à queda de um provedor inteiro, um evento raro mas que acontece.

## O custo real do multi-cloud

Cada provedor tem APIs, IAM, rede e observabilidade diferentes. Sem uma camada comum (Terraform, Kubernetes, Crossplane), a equipe mantém conhecimento e automação em dobro.

```hcl
# o mesmo módulo, providers diferentes
module "app_aws" {
  source    = "./modules/app"
  providers = { cloud = aws }
}

module "app_gcp" {
  source    = "./modules/app"
  providers = { cloud = google }
}
```

Na prática, o módulo nunca é idêntico: VPC e Security Group não têm equivalente exato no GCP, e o IAM é outro modelo. Há também a transferência de dados entre provedores, cobrada na saída de cada um.

| Estratégia | O que resolve | Custo |
|---|---|---|
| Multi-AZ num provedor | queda de data center | baixo |
| Multi-região num provedor | queda de região | médio: dados replicados, DNS de failover |
| Multi-cloud ativo-ativo | queda de provedor e lock-in | alto: tudo em dobro, mínimo denominador comum |
| Multi-cloud por carga | regulação, melhor serviço | médio: cada carga num lugar |

Antes de adotar multi-cloud "por segurança", vale ver se a operação já lida bem com **uma** nuvem e com várias regiões nela. Multi-cloud mal feito aumenta a chance de erro sem entregar a resiliência prometida.

## Quando dá errado

| Sintoma | Causa provável | Como confirmar |
|---|---|---|
| time de aplicação acionado por falha do PaaS | fronteira de responsabilidade não documentada | página de status do provedor e o runbook |
| custo de rede alto entre nuvens | dados trafegando entre provedores | fatura por transferência de saída (egress) |
| módulo Terraform "multi-cloud" cheio de `if` | abstração forçada sobre serviços diferentes | módulos separados por provedor com interface comum |
| ninguém sabe operar a segunda nuvem | conhecimento concentrado | exercícios de failover periódicos |
| vazamento de dados num SaaS | permissões de compartilhamento abertas | auditoria de acessos e compartilhamentos no SaaS |

## Teste seu entendimento

<details>
<summary>Uma aplicação no Cloud Run usa uma biblioteca com vulnerabilidade crítica. Quem corrige?</summary>
<p>Você. O PaaS cuida do SO e do runtime da plataforma, mas as dependências estão dentro da sua imagem ou do seu código.</p>
</details>

<details>
<summary>Em que modelo o cliente deixa de ser responsável pelos dados e acessos?</summary>
<p>Em nenhum. Mesmo no SaaS, quem tem conta, que permissões cada um tem e o que é compartilhado são decisões do cliente.</p>
</details>

<details>
<summary>A empresa quer resiliência contra a queda de uma região. Multi-cloud é o primeiro passo?</summary>
<p>Normalmente não. Multi-região no mesmo provedor resolve a queda de região com muito menos custo e complexidade. Multi-cloud entra quando há exigência regulatória, de negociação, ou depois que multi-região já está maduro.</p>
</details>
