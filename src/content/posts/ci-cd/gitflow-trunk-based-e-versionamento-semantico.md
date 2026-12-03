---
title: "GitFlow, Trunk-Based e Versionamento Semântico"
description: "Como escolher o modelo de branches (GitFlow ou Trunk-Based) e numerar as versões entregues com SemVer."
date: 2026-10-17
prerequisites: [ci-cd/integracao-entrega-e-implantacao-continuas]
related: [ci-cd/pipeline-com-github-actions, cloud/cicd-estrategias-blue-green-canary-rolling]
updatedDate: 2026-12-01
fontes:
  - { titulo: "nvie.com: A successful Git branching model", url: "https://nvie.com/posts/a-successful-git-branching-model/" }
  - { titulo: "Trunk Based Development", url: "https://trunkbaseddevelopment.com/" }
  - { titulo: "Versionamento Semântico 2.0.0", url: "https://semver.org/lang/pt-BR/" }
  - { titulo: "Conventional Commits", url: "https://www.conventionalcommits.org/pt-br/v1.0.0/" }
---

![Grafo de Git animado: a main começa na tag v1.4.0; uma branch curta feat/checkout nasce e volta no mesmo dia; a main recebe a tag v1.5.0; depois uma branch fix/timeout volta para a main com a tag v1.5.1](./img/trunk-based-semver.gif)

## Em 30 segundos

- **GitFlow** organiza o trabalho em branches longas (`main`, `develop`) e serve bem a quem lança versões numeradas e mantém mais de uma em paralelo.
- **Trunk-Based** integra tudo na `main` várias vezes ao dia, com branches de horas e feature flags. Combina com deploy contínuo.
- **SemVer** dá significado ao número da versão: `MAJOR` quebra, `MINOR` adiciona, `PATCH` corrige.

## Por que o modelo de branches importa

A forma como a equipe organiza as branches impacta diretamente a produtividade, a integração e a cadência de entrega. Os dois modelos mais comuns são o **GitFlow** e o **Trunk-Based Development**.

## GitFlow

Pensado para projetos com ciclos de release bem definidos e equipes maiores.

![Grafo de Git animado do GitFlow: a develop nasce da main na v1.1.0; a feature/upload sai da develop e volta para ela; a release/1.2.0 sai da develop, recebe uma correção e entra na main com a tag v1.2.0, voltando também para a develop; depois um hotfix/1.2.1 sai da main, entra nela com a tag v1.2.1 e é integrado à develop](./img/gitflow-fluxo.gif)

**Branches de longa duração:**

- `main`: código estável, pronto para produção. É onde ficam as *tags* de versão.
- `develop`: base do desenvolvimento e origem das demais branches.

**Branches de curta duração:**

- `feature/*`: nova funcionalidade, criada a partir da `develop` e integrada de volta a ela.
- `release/*`: criada a partir da `develop` para testes mais robustos antes de virar versão. Se aparecem problemas, a correção volta pela `develop`; quando tudo está pronto, é integrada à `main` e recebe uma tag.
- `hotfix/*`: criada a partir da `main` para corrigir um bug crítico em produção e integrada à `main` **e** à `develop`.

```bash
git checkout develop
git checkout -b feature/upload-de-imagem
# ... commits ...
git checkout develop && git merge --no-ff feature/upload-de-imagem

git checkout -b release/1.2.0 develop
# testes finais, ajustes
git checkout main && git merge --no-ff release/1.2.0
git tag -a v1.2.0 -m "Release 1.2.0"
```

> `hotfix` é só para erro que impede o uso do software (falha de segurança, banco fora do ar). Botão torto não justifica branch de hotfix.

**Vantagens:** isolamento de funcionalidades em desenvolvimento, ciclo de vida claro e maior estabilidade nas releases.

**Desvantagens:** complexidade com muitas branches ativas e pouco dinamismo quando o deploy é contínuo.

## Trunk-Based Development

A premissa é uma única branch principal (`main`/`trunk`) onde todos integram com frequência, várias vezes ao dia, em mudanças pequenas. Branches de curta duração são permitidas, mas o comum é o código ir direto para a `main` (ou via PRs curtos), usando **feature flags** para esconder o que ainda não está pronto.

Para funcionar, a `main` precisa estar sempre liberável, o que exige uma **suíte de testes robusta** rodando a cada integração.

**Vantagens:** menos conflitos de merge, feedback rápido, menos sobrecarga de manutenção de branches e excelente encaixe com [[integracao-entrega-e-implantacao-continuas|CI/CD]].

**Desvantagens:** exige disciplina e automação de testes, e dificulta grandes reescritas que demoram a ficar prontas.

## Qual escolher?

| Critério                  | GitFlow                          | Trunk-Based                     |
| :------------------------ | :------------------------------- | :------------------------------ |
| Ritmo de entrega          | Releases planejadas              | Deploy contínuo                 |
| Tamanho típico do time    | Maior, com múltiplas versões     | Menor, ou com alta maturidade   |
| Exigência de testes       | Moderada (validação na release)  | Alta (a `main` é sempre liberável) |
| Complexidade de branches  | Alta                             | Baixa                           |

Regra prática: se você publica versões numeradas e mantém mais de uma em paralelo (software instalado, bibliotecas), o GitFlow ajuda. Se faz deploy contínuo de um serviço web e tem pipeline e testes confiáveis, o Trunk-Based costuma render mais.

## Versionamento Semântico (SemVer)

Seja qual for o modelo, as versões entregues precisam de uma numeração que comunique o **significado** da mudança. O SemVer usa o formato **MAJOR.MINOR.PATCH** (ex.: `1.9.0`):

| Parte | Incrementar quando...                                  | Compatibilidade |
| :---- | :----------------------------------------------------- | :-------------- |
| MAJOR | há mudanças **incompatíveis** na API                   | Quebra          |
| MINOR | se adiciona funcionalidade de forma retrocompatível    | Mantém          |
| PATCH | se corrige bug de forma retrocompatível                | Mantém          |

Ao subir o MAJOR, MINOR e PATCH voltam a 0; ao subir o MINOR, o PATCH volta a 0.

### Sufixos

- **Pré-lançamento** (`-`): versão instável, com precedência menor que a normal. `1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-beta < 1.0.0-rc.1 < 1.0.0`.
- **Metadados de build** (`+`): ex. `1.0.0+20130313`. São **ignorados** na precedência.

### Regras importantes

- **Imutabilidade:** uma versão lançada nunca é alterada; qualquer mudança vira nova versão.
- **`0.y.z`:** desenvolvimento inicial, a API não é considerada estável.
- **`1.0.0`:** define a API pública como estável; vale se já há produção ou quem dependa dela.
- **Deprecação:** avise em uma versão MINOR antes de remover algo em uma MAJOR.
- **Quebrou a API sem querer?** Corrija logo, lance uma nova versão que restaure a compatibilidade e avise os usuários.

## Juntando tudo no pipeline

No GitFlow, a branch de `release/*` é onde a versão é fechada: o merge na `main` recebe uma tag SemVer (`v1.2.0`). Nos dois modelos, vale **automatizar a geração da versão e da tag** no pipeline (por exemplo, a partir de Conventional Commits), para que o número da versão seja consequência do que mudou, e não uma decisão manual sujeita a erro.

Com Conventional Commits, o mapeamento é direto:

![Diagrama animado: a partir da última tag v1.4.2, um commit fix: timeout leva à v1.4.3 (PATCH), um feat: cupom leva à v1.5.0 (MINOR) e um feat!: remove /v1 leva à v2.0.0 (MAJOR, quebra a API); commits docs:, chore: e refactor: não geram release](./img/semver-proxima-versao.gif)

| Commit | Exemplo | Versão |
|---|---|---|
| `fix:` | `fix: timeout no pagamento` | PATCH (`1.5.0 → 1.5.1`) |
| `feat:` | `feat: checkout em uma página` | MINOR (`1.4.0 → 1.5.0`) |
| `feat!:` ou rodapé `BREAKING CHANGE:` | `feat!: remove a API v1` | MAJOR (`1.5.1 → 2.0.0`) |
| `docs:`, `chore:`, `refactor:` | `docs: atualiza o README` | nenhuma release |

Ferramentas como semantic-release e release-please leem o histórico desde a última tag, calculam a próxima versão, geram o changelog e criam a tag no pipeline.

## Na prática: Trunk-Based com tags SemVer

O GIF do topo, reproduzido num repositório vazio. Rode num diretório temporário:

```bash
git init -b main lab-trunk && cd lab-trunk
git commit --allow-empty -m "feat: carrinho"
git tag -a v1.4.0 -m "v1.4.0"

git switch -c feat/checkout                 # branch curta, de horas
git commit --allow-empty -m "feat: checkout atrás de feature flag"
git switch main
git commit --allow-empty -m "docs: readme"  # outra pessoa integrou nesse meio tempo

git merge --no-ff feat/checkout -m "Merge feat/checkout"
git branch -d feat/checkout                 # branch curta morre no merge
git tag -a v1.5.0 -m "v1.5.0"               # feat → MINOR
```

O histórico mostra a branch que viveu pouco e voltou:

```console
$ git log --oneline --graph --decorate
*   4c1e9a2 (HEAD -> main, tag: v1.5.0) Merge feat/checkout
|\
| * 8b7f3d0 feat: checkout atrás de feature flag
* | e2a915c docs: readme
|/
* 1d0c6b4 (tag: v1.4.0) feat: carrinho

$ git describe --tags
v1.5.0
```

Os hashes vão ser outros na sua máquina. O `git describe` é útil no pipeline: num commit depois da tag, ele devolve algo como `v1.5.0-3-g8b7f3d0` (três commits depois da `v1.5.0`), um bom identificador para builds que ainda não são release.

## Quando dá errado

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| merge da feature com dezenas de conflitos | branch viveu semanas longe da base | branches menores; integrar a base nela todo dia |
| `develop` e `main` divergiram no GitFlow | hotfix entrou na `main` e não voltou para a `develop` | todo hotfix vai para as duas |
| a `main` quebra várias vezes por semana no Trunk-Based | testes insuficientes para a frequência de integração | pipeline obrigatório antes do merge e feature flags |
| versão `1.4.2` com mudança que quebra clientes | SemVer decidido à mão | gerar a versão a partir dos commits |
| alguém refez a tag `v1.5.0` em outro commit | tag tratada como mutável | proteger tags no Git hosting; versão lançada não muda |

## Teste seu entendimento

<details>
<summary>Desde a <code>v2.3.1</code> entraram um <code>fix:</code> e um <code>feat:</code>. Qual a próxima versão?</summary>
<p><code>v2.4.0</code>. O maior tipo de mudança decide: houve funcionalidade nova compatível, então sobe o MINOR e o PATCH volta a zero.</p>
</details>

<details>
<summary>No Trunk-Based, como entregar uma funcionalidade que leva três semanas sem manter uma branch longa?</summary>
<p>Integrando em pedaços pequenos na <code>main</code>, desligados por uma feature flag. O código vai para produção, mas o usuário só vê a funcionalidade quando a flag for ligada.</p>
</details>

<details>
<summary>Em <code>1.0.0-rc.1</code> e <code>1.0.0+build.42</code>, o que significam o <code>-</code> e o <code>+</code>?</summary>
<p>O <code>-</code> marca uma pré-release, que vem antes da <code>1.0.0</code> na ordem. O <code>+</code> só anexa metadados de build e é ignorado na comparação de versões.</p>
</details>
