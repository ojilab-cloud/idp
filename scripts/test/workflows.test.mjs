import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';

const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const pilot = readFileSync(new URL('../../.github/workflows/sensor-pilot.yml', import.meta.url), 'utf8');

function checkValidation(source) {
  source = source.replace(/^\s*#.*$/gm, '');
  assert.match(source, /on:\n {2}pull_request:\n {2}merge_group:/);
  assert.match(source, /permissions:\n {2}contents: read\n/);
  assert.doesNotMatch(source, /id-token:|\$\{\{\s*secrets\.|manager-token:|cicd-sensor-action@|bot-id:|environment:/);
  assert.deepEqual([...source.matchAll(/^ {2}(\w+):\n {4}runs-on: (.+)$/gm)].map((m) => [m[1], m[2]]), [
    ['check', 'ubuntu-24.04'], ['idpctl', 'ubuntu-24.04'], ['infra', 'ubuntu-24.04'], ['e2e', 'ubuntu-24.04'],
  ]);
  assert.equal((source.match(/persist-credentials: false/g) ?? []).length, 4);
  assert.equal((source.match(/setup-takumi-guard-npm@/g) ?? []).length, 2);
  assert.equal((source.match(/setup-takumi-guard-golang@/g) ?? []).length, 1);
  for (const command of ['pnpm run check', 'mise run idpctl:check', 'terraform -chdir=infra test', 'pnpm run e2e']) {
    assert.ok(source.includes(`run: ${command}`));
  }
}

function checkPilot(source) {
  source = source.replace(/^\s*#.*$/gm, '');
  assert.match(source, /on:\n {2}workflow_dispatch:\n\npermissions:\n {2}contents: read\n/);
  assert.doesNotMatch(source, /pull_request|merge_group|secrets\.|manager-auth:|github-token:|continue-on-error:|upload-artifact@/);
  assert.match(source, /if: github.repository == 'ojilab-cloud\/idp' && github.ref == 'refs\/heads\/main' && github.event_name == 'workflow_dispatch'/);
  assert.match(source, /runs-on: ubuntu-24.04\n {4}timeout-minutes: 10\n {4}environment: cicd-sensor\n {4}permissions:\n {6}contents: read\n {6}id-token: write/);
  const steps = source.slice(source.indexOf('    steps:\n')).split(/\n {6}- /).slice(1);
  assert.equal(steps.length, 5);
  assert.match(steps[0], /^id: auth\n/);
  assert.match(steps[0], /uses: flatt-security\/shisho-cloud-action@85917b87b9344f2d6de761ac2c8ef4433775bcf3 # v1.2.0/);
  assert.match(steps[0], /bot-id: \$\{\{ vars.TAKUMI_SENSOR_BOT_ID \}\}\n {10}export-token: true\n {10}expires-in-minutes: 25/);
  assert.match(steps[1], /uses: cicd-sensor\/cicd-sensor-action@a3012dd223e148a4d941e5fe456d275c9127746c # v0.0.42/);
  assert.match(steps[1], /cicd-sensor-version: v0.0.50/);
  assert.match(steps[1], /manager-url: https:\/\/manager.cicdsensor.cloud.shisho.dev/);
  assert.match(steps[1], /manager-token: \$\{\{ steps.auth.outputs.token \}\}/);
  for (const input of ['enable-html-report', 'enable-debug', 'enable-attestation-artifact']) {
    assert.ok(steps[1].includes(`${input}: false`));
  }
  assert.equal((source.match(/steps.auth.outputs.token/g) ?? []).length, 1);
  assert.match(steps[2], /uses: actions\/checkout@[a-f0-9]{40}/);
  assert.match(steps[2], /persist-credentials: false/);
  assert.match(steps[3], /install_args: terraform/);
  assert.match(steps[4], /run: terraform -chdir=infra fmt -check -recursive -diff/);
  assert.equal((source.match(/\n {8}run:/g) ?? []).length, 1);
}

test('PR and merge queue validation remain credential-free with Guard and existing tests', () => checkValidation(ci));
test('main-only pilot isolates Manager authentication from PR validation and deployment', () => checkPilot(pilot));
test('reject OIDC added to validation', () => assert.throws(() => checkValidation(ci.replace('contents: read', 'contents: read\n  id-token: write'))));
test('reject pilot dispatch on arbitrary refs', () => assert.throws(() => checkPilot(pilot.replace("github.ref == 'refs/heads/main'", 'true'))));
test('reject public sensor upload', () => assert.throws(() => checkPilot(pilot.replace('enable-debug: false', 'enable-debug: true'))));
test('reject token copied to workload environment', () => assert.throws(() => checkPilot(`${pilot}\n    env:\n      TOKEN: \${{ steps.auth.outputs.token }}\n`)));
