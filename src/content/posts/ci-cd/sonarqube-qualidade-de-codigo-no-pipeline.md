---
title: "SonarQube: qualidade de código no pipeline"
description: "O que o SonarQube analisa, como subir um servidor com Docker e como integrá-lo ao build e ao CI/CD."
date: 2026-10-17
updatedDate: 2026-12-02
prerequisites: [ci-cd/integracao-entrega-e-implantacao-continuas]
related: [ci-cd/pipeline-com-github-actions, ci-cd/pipeline-com-gitlab-ci]
fontes:
  - { titulo: "SonarQube Server Documentation", url: "https://docs.sonarsource.com/sonarqube-server/latest/" }
  - { titulo: "Sonar Docs: Understanding quality gates", url: "https://docs.sonarsource.com/sonarqube-server/quality-standards-administration/managing-quality-gates/introduction-to-quality-gates" }
  - { titulo: "Martin Fowler: Technical Debt", url: "https://martinfowler.com/bliki/TechnicalDebt.html" }
---

![Animação de métrica: duas condições falharam no Quality Gate e o status é FAILED; a barra de duplicação no código novo chega a 6%, acima do máximo de 3%; embaixo, cobertura de 74% contra o mínimo de 80%, duplicação de 6% e zero vulnerabilidades novas](./img/sonar-quality-gate.gif)

## Em 30 segundos

- O **SonarQube** analisa o código em busca de bugs, vulnerabilidades, code smells, duplicação e falta de cobertura de testes.
- O que muda o jogo é o **Quality Gate**: condições que, se não forem atendidas, **falham o pipeline**.
- As condições valem para o **código novo**. Assim, um projeto legado cheio de problemas pode adotar o gate sem precisar corrigir tudo antes.

## O que é

O **SonarQube** é uma plataforma que inspeciona continuamente a qualidade do código-fonte. Ele identifica:

- **Bugs**: código que provavelmente se comporta errado.
- **Vulnerabilidades** e **security hotspots**: falhas de segurança confirmadas e trechos sensíveis que precisam de revisão humana. Isso faz dele uma peça de SAST no DevSecOps.
- **Code smells**: código que funciona, mas é difícil de manter.
- **Cobertura de testes** e **duplicação de código**.

Suporta Java, JavaScript, TypeScript, Python, C#, Go, PHP e outras linguagens, e se integra a Jenkins, GitHub Actions, GitLab CI e Azure DevOps. A versão SaaS se chama **SonarQube Cloud** (antigo SonarCloud).

## Como funciona

1. **Servidor**: guarda o histórico e mostra os resultados. Roda em Docker, num servidor próprio ou como SaaS.
2. **Scanner**: roda no pipeline, analisa o código e envia o relatório. Integra-se a Maven, Gradle, dotnet e npm, ou roda como CLI.
3. **Quality Gate**: o servidor avalia o relatório contra as condições do gate e devolve `OK` ou `ERROR`.

A cobertura não é calculada pelo SonarQube: ele **lê** o relatório gerado pelos testes (JaCoCo, lcov, coverage.xml). Sem esse relatório, a cobertura aparece como zero.

## O Quality Gate e o "código novo"

O gate padrão, **Sonar way**, aplica as condições ao código novo: o que mudou desde a versão anterior ou desde a criação da branch. Ele exige, entre outras condições, cobertura de pelo menos 80% e no máximo 3% de linhas duplicadas no código novo, além de nenhum problema novo de confiabilidade ou segurança e todos os security hotspots revisados.

Essa abordagem, chamada *Clean as You Code*, é o que torna o gate viável num sistema existente. Exigir 80% de cobertura no projeto inteiro travaria o time por meses; exigir 80% no código que está sendo escrito hoje é razoável, e a qualidade geral melhora aos poucos.

## Subindo o servidor

```bash
docker run -d --name sonarqube -p 9000:9000 sonarqube:community
```

A interface fica em `http://localhost:9000` (usuário e senha iniciais `admin`/`admin`, com troca obrigatória no primeiro acesso). O SonarQube usa Elasticsearch internamente, e num host Linux pode ser preciso aumentar um limite do kernel antes:

```bash
sudo sysctl -w vm.max_map_count=524288
```

Em produção, use um PostgreSQL externo em vez do banco embutido, que serve só para avaliação.

## Analisando um projeto

Com Maven:

```bash
mvn clean verify sonar:sonar \
  -Dsonar.projectKey=meu-projeto \
  -Dsonar.host.url=http://localhost:9000 \
  -Dsonar.token=$SONAR_TOKEN \
  -Dsonar.qualitygate.wait=true
```

Com o scanner em container, para qualquer linguagem:

```bash
docker run --rm --network host \
  -e SONAR_HOST_URL=http://localhost:9000 \
  -e SONAR_TOKEN=$SONAR_TOKEN \
  -v "$PWD:/usr/src" \
  sonarsource/sonar-scanner-cli \
  -Dsonar.projectKey=meu-projeto \
  -Dsonar.qualitygate.wait=true
```

O `sonar.qualitygate.wait=true` é o detalhe que importa: o scanner espera o servidor avaliar o gate e **sai com erro** se ele falhar. Sem esse parâmetro, o scanner só envia o relatório e o pipeline segue verde, mesmo com o gate vermelho.

> O token nunca vai no repositório: guarde-o como segredo do pipeline. Versões recentes do SonarQube usam `sonar.token`; `sonar.login` é a forma antiga.

O status do gate também pode ser consultado pela API, útil para scripts e painéis:

```bash
curl -s -u "$SONAR_TOKEN:" \
  "http://localhost:9000/api/qualitygates/project_status?projectKey=meu-projeto"
```

A resposta traz `"status": "OK"` ou `"status": "ERROR"`, junto com cada condição avaliada.

## Métricas que importam

| Métrica | O que mede |
|---|---|
| Coverage | percentual do código executado pelos testes |
| Duplications | linhas repetidas em blocos |
| Reliability (bugs) | código com comportamento provavelmente errado |
| Security (vulnerabilities) | falhas de segurança confirmadas |
| Security Hotspots | trechos sensíveis que alguém precisa revisar |
| Maintainability (code smells) | dificuldade de manutenção |
| Technical Debt | tempo estimado para corrigir os code smells |

## No pipeline

O SonarQube entra depois dos testes (que geram o relatório de cobertura) e antes do build da imagem. No GitHub Actions:

```yaml
- run: npm test -- --coverage   # gera coverage/lcov.info
- name: SonarQube Scan
  uses: SonarSource/sonarqube-scan-action@v5
  env:
    SONAR_TOKEN: ${{ secrets.SONAR_TOKEN }}
    SONAR_HOST_URL: ${{ secrets.SONAR_HOST_URL }}
  with:
    args: >
      -Dsonar.projectKey=meu-projeto
      -Dsonar.javascript.lcov.reportPaths=coverage/lcov.info
      -Dsonar.qualitygate.wait=true
```

Em pull requests, o SonarQube também comenta direto no PR com o resultado do gate (a análise de branches e PRs exige a edição Developer ou superior, ou o SonarQube Cloud). Veja a estrutura geral em [[pipeline-com-github-actions|Pipeline com GitHub Actions]] e [[pipeline-com-gitlab-ci|Pipeline com GitLab CI]].

## Quando dá errado

| Sintoma | Causa provável | Como resolver |
|---|---|---|
| gate vermelho e pipeline verde | scanner sem `sonar.qualitygate.wait=true` | adicione o parâmetro |
| cobertura sempre 0% | relatório de cobertura não gerado ou caminho errado | gere antes do scan e aponte o `reportPaths` |
| container do SonarQube morre ao iniciar | `vm.max_map_count` baixo para o Elasticsearch | `sysctl -w vm.max_map_count=524288` |
| centenas de problemas em código gerado | pastas como `dist/` e `generated/` na análise | `sonar.exclusions` |
| time ignora os resultados | gate não bloqueia ou tem condições demais | poucas condições, no código novo, e bloqueantes |

## Teste seu entendimento

<details>
<summary>Por que o Quality Gate olha para o código novo e não para o projeto inteiro?</summary>
<p>Porque exigir que todo o código legado atenda às condições impediria qualquer entrega. Garantindo que o código escrito agora seja bom, a qualidade do projeto sobe aos poucos, sem travar o time.</p>
</details>

<details>
<summary>O scanner rodou, o gate está vermelho na interface, mas o pipeline passou. O que faltou?</summary>
<p>O parâmetro <code>sonar.qualitygate.wait=true</code>, que faz o scanner esperar o resultado do gate e falhar quando ele não passa.</p>
</details>

<details>
<summary>Qual a diferença entre uma vulnerabilidade e um security hotspot?</summary>
<p>A vulnerabilidade é um problema confirmado que precisa ser corrigido. O hotspot é um trecho sensível (uma consulta SQL montada, um uso de criptografia) que precisa de revisão humana para decidir se há risco real.</p>
</details>
