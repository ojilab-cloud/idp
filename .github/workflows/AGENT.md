# GitHub Actions agent contract

このディレクトリの workflow を作成または変更するエージェントは、各 job の実行環境、依存取得、KVM 要件を確認してから YAML を編集してください。

## Runner の選択

Public リポジトリの PR と merge queue の検証 job は GitHub-hosted `ubuntu-24.04` を使用します。`ci.yml` の job 名と既存の検証を維持し、OIDC、secret、sensor を追加しません。Guard は bot-id を指定しない匿名モードで使用します。

`sensor-pilot.yml` は通常の CI とは別の手動検証です。`deploy.yml` はこの pilot の対象外で、runner と認証方式も変更していません。

## Takumi Guard

npm、PyPI、RubyGems、Go Modules、Packagist から依存を取得する job は、最初の依存取得より前に対応する `flatt-security/setup-takumi-guard-*` Action を置きます。

Cargo、APT、依存取得を行わない job に、対応しない Guard Action を形式的に追加してはいけません。
すべての job は、対応 Guard を使用するか、対応対象の依存取得がないことを確認してください。

Guard の Action が設定した registry や proxy の環境変数を、後続の script で固定値に上書きしてはいけません。
既存値を保つ必要がある場合は、`${VARIABLE:-default}` の形で fallback だけを指定してください。

## main 限定の cicd-sensor pilot

`sensor-pilot.yml` は `ojilab-cloud/idp` の `main` に対する `workflow_dispatch` だけを実行します。専用 Environment は `cicd-sensor`、job 権限は `contents: read` と `id-token: write` に限定します。既存 CI の Terraform format check だけを再利用し、provider の取得、Terraform init、テスト、デプロイは実行しません。

先頭で Shisho Cloud Action v1.2.0 を使ってキーレス認証し、直後に sensor Action v0.0.42 と agent v0.0.50 を起動します。両 Action は pinact で SHA 固定します。`export-token: true` で masked step output を取得し、同じ job の sensor の `manager-token` だけに渡します。shishoctl へのログインや token の環境変数への export は行いません。job の timeout は 10 分、token の有効期限は post 処理の余裕を含めて 25 分です。

Manager は公式の `https://manager.cicdsensor.cloud.shisho.dev` を指定します。Manager モードでは repository の `.cicd-sensor/` を読み込まないため、standalone 用 config は追加しません。HTML、debug、attestation の upload は明示的に無効にします。sensor は checkout より前に起動し、checkout は `persist-credentials: false` にします。

### 実行前の準備と確認

運用者は次を確認してから pilot を手動実行します。workflow を追加しただけでは、これらの外部設定は作成されません。

- GitHub Environment `cicd-sensor` を作成し、deployment branch policy を `main` のみに限定します。必要に応じて承認者も設定します。デプロイ用の secret は置きません。
- 専用の Shisho Cloud bot に「Takumi Runnerトレース送信者」だけを付与します。Guard bot や設定管理用 bot は再利用しません。
- bot の信頼条件を Organization `ojilab-cloud`、repository `idp`、subject `repo:ojilab-cloud/idp:environment:cicd-sensor` に限定します。公式手順に従い audience は空欄にします。他サービスがこの subject を信頼しないことも確認します。
- Environment variable `TAKUMI_SENSOR_BOT_ID` に専用 bot の公開 ID を登録します。長期 token や API key は使いません。
- agent v0.0.50 の release が immutable であることを確認します。Action は agent を download しますが checksum を検証しないため、Action の SHA 固定だけで binary の完全性を保証したとは扱いません。
- sensor は root で動作し、Manager token は job 実行中に runner user が読める一時ファイルに保存されます。OIDC も同じ job の全 step が利用できるため、未レビューの依存コードや追加の処理を pilot に入れません。

実行後は sensor の ready と post 処理だけでなく、Takumi コンソールで該当 run/job の trace 受信も確認します。agent の終了や job の成功だけでは Manager への到達を保証しません。

## OIDC token の job 境界

OIDC 認証と sensor を別 job に分割してはいけません。
GitHub Actions は secret と判定した job output を downstream job に送信しないため、公式例の `needs.auth.outputs.token` はこの構成では空になります。

失敗時には次のいずれかが記録されます。

```text
Skip output 'token' since it may contain secret.
manager-token is empty
```

同じ job の `${{ steps.auth.outputs.token }}` を直接参照してください。
Base64 などの変換で masking を回避してはいけません。
job 分割が外部要件として必須になった場合は、外部 secret store の opaque handle または API key を別途設計し、このテンプレートの OIDC 構成を流用しないでください。

## 1Password Workload Identity

production deploy jobはGitHub Environment `production`を指定し、job-level permission `id-token: write`を付与します。
1PasswordのGitHub Actions destinationは、対象repository、workflow path、`main` branch、GitHub Environment `production`へ限定します。

基盤の規約の正本は [ojilab-internal の workflow 契約](https://github.com/ojilab-cloud/ojilab-internal/blob/main/.github/workflows/AGENTS.md) と [secret 規約](https://github.com/ojilab-cloud/ojilab-internal/blob/main/docs/conventions/secret.md) にあります。アプリ repository の認証には repository variables `OP_WORKLOAD_ID` と `OP_ENVIRONMENT_ID`、organization secret `OP_INTEGRATION_KEY`（visibility `all`）を使います。
同名の repository secret は org secret を上書きするため作成しません。Environment secret にも複製しません。
Integration は `GitHub(ojilab-cloud)` を使います。キーは org の Integration Key を保管している Vault の専用 item に置き、具体的な保管先は組織内向けの secret 規約で確認します。公開 repository には内部の Vault 名や item 名を書きません。
`OP_SERVICE_ACCOUNT_TOKEN`とSecret Reference URIを使うService Account方式へ戻してはいけません。

```yaml
- name: Load deployment secrets
  uses: 1password/load-secrets-action@70062d7a876d3eb6334754fa26efd2fbd90c32f2 # v5.0.1
  with:
    export-env: true
  env:
    OP_WORKLOAD_ID: ${{ vars.OP_WORKLOAD_ID }}
    OP_ENVIRONMENT_ID: ${{ vars.OP_ENVIRONMENT_ID }}
    OP_INTEGRATION_KEY: ${{ secrets.OP_INTEGRATION_KEY }}
```

依存取得があるjobでは、依存取得を終えてからSecretを読み込みます。
pull requestのvalidation jobへOIDC permissionや1Password credentialを渡してはいけません。

## Merge Queue の workflow trigger

Public リポジトリで required check にする workflow は、`pull_request` と `merge_group` の両方で実行します。

```yaml
on:
  pull_request:
  merge_group:
```

required check が `merge_group` で起動しない場合、Merge Queue は結果を待ち続けた後に失敗します。

## External Action の pin

GitHub 公式の `actions/*` を含む外部 Action と reusable workflow は、mise で管理する pinact を使って40文字の commit SHAに固定します。
tag、branch、短縮SHAをチェックインしてはいけません。
SHAを手作業で検索、転記、更新してはいけません。

新規参照を固定する場合は、tagを指定してから pinact を実行します。

```sh
mise install pinact
GITHUB_TOKEN="$(gh auth token)" mise run actions:pin
GITHUB_TOKEN="$(gh auth token)" mise run actions:check
```

Action を更新する場合は、pinact の update を使います。

```sh
GITHUB_TOKEN="$(gh auth token)" mise run actions:update
GITHUB_TOKEN="$(gh auth token)" mise run actions:check
```

チェックインする参照には、pinact が生成した SHA と人間が読める version comment を残します。

```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
```

リポジトリ内の local Action（`./.github/actions/example`）は外部参照ではないため、pinact の対象外です。

## 検証

workflow を変更したら、少なくとも次を実行します。`workflows.test.mjs` は pilot の main 制限、token の用途、upload 無効化、PR 側の権限と既存検証の維持を検査します。

```sh
node --test scripts/test/workflows.test.mjs
GITHUB_TOKEN="$(gh auth token)" mise run actions:check
actionlint -ignore 'label "takumi-runner" is unknown' .github/workflows/*.yml .github/workflows/*.yaml
```

対象拡張子のファイルが存在しない場合は、actionlint の引数からその glob を外してください。
`takumi-runner` は Organization の custom runner label なので、その警告だけを除外します。
他の構文、式、権限、workflow エラーを除外してはいけません。

## 参照資料

- [Takumi Guard クイックスタート](https://shisho.dev/docs/ja/t/guard/quickstart/index.md)
- [Takumi Runner クイックスタート](https://shisho.dev/docs/ja/t/runner/quickstart)
- [cicd-sensor と Shisho Cloud の連携](https://shisho.dev/docs/ja/t/runner/features/cicdsensor-integration.md)
- [GitHub Actions job output](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idoutputs)
