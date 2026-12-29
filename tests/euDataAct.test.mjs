import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  CREEM_SOLO_PASS_9_URL,
  CREEM_TEAM_PASS_49_URL,
  TECHNICAL_DISCLAIMER,
  buildMarkdownReport,
  buildSarifReport,
  extractCheckoutId,
  formatAllowance,
  scanFileContent,
  summarizeAudit,
} = require('../src/euDataActRules.js');
const { resolveSafePath, runCli } = require('../src/cli.js');

test('flags prohibited egress fees, oversized notice/transition, short retrieval, and closed export formats', () => {
  const manifest = JSON.stringify({
    openapi: '3.1.0',
    'x-eu-data-act': {
      egressFeeEur: 12.5,
      noticePeriodDays: 90,
      transitionPeriodDays: 45,
      retrievalWindowDays: 14,
      exportFormats: ['proprietary'],
    },
  });
  const res = scanFileContent('eu-data-act-switching.json', manifest);
  const codes = new Set(res.findings.map((f) => f.code));
  assert.ok(codes.has('DA_ART29_EGRESS_FEE_PROHIBITED'));
  assert.ok(codes.has('DA_ART25_NOTICE_EXCEEDS_2_MONTHS'));
  assert.ok(codes.has('DA_ART25_TRANSITION_EXCEEDS_30_DAYS'));
  assert.ok(codes.has('DA_ART25_RETRIEVAL_BELOW_30_DAYS'));
  assert.ok(codes.has('DA_ART30_MISSING_OPEN_EXPORT_FORMAT'));
  assert.ok(codes.has('DA_ART25_MISSING_EXPORT_SCOPE'));
});

test('passes compliant switching manifest with 0 egress fees and open export formats', () => {
  const compliant = JSON.stringify({
    openapi: '3.1.0',
    'x-eu-data-act': {
      egressFeeEur: 0,
      noticePeriodDays: 30,
      transitionPeriodDays: 30,
      retrievalWindowDays: 30,
      exportFormats: ['json', 'csv', 'parquet'],
      exportableDataCategories: ['tenant_records', 'audit_logs'],
      switchingDocsUrl: 'https://example.org/switching',
    },
  });
  const res = scanFileContent('cloud-switching.json', compliant);
  assert.equal(res.findings.length, 0);
});

test('scans Terraform/YAML lines for egress fees, insecure http export URL, and prevent_destroy review', () => {
  const tf = [
    'egress_fee = 0.09',
    'export_url = "http://export.example.org/dump"',
    'resource "aws_s3_bucket" "customer_export" { lifecycle { prevent_destroy = true } }',
  ].join('\n');
  const codes = new Set(scanFileContent('main.tf', tf).findings.map((f) => f.code));
  assert.ok(codes.has('DA_ART29_EGRESS_FEE_PROHIBITED'));
  assert.ok(codes.has('DA_ART30_INSECURE_EXPORT_ENDPOINT'));
  assert.ok(codes.has('DA_IAC_EXPORT_LOCK_REVIEW'));
});

test('builds SARIF 2.1.0, Markdown report, CLI summary, and enforces Track B & copy redlines', () => {
  fs.mkdirSync('E:\\Temp', { recursive: true });
  const tmpDir = fs.mkdtempSync('E:\\Temp\\eu-data-act-test-');
  try {
    fs.writeFileSync(path.join(tmpDir, 'cloud-switching.json'), JSON.stringify({ egressFeeEur: 5, exportFormats: ['csv'] }));
    assert.throws(() => resolveSafePath(tmpDir, '../escape.sarif'), /inside target workspace/);
    const cli = runCli({ dir: tmpDir, sarif: '.eu-data-act/report.sarif.json', failOnCritical: true });
    assert.equal(cli.ok, false);
    assert.ok(fs.existsSync(cli.writtenSarif));
    const sarif = buildSarifReport(summarizeAudit(['cloud-switching.json'], cli.audit.findings));
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.version, '1.0.0');
    assert.ok(buildMarkdownReport(cli.audit).includes(TECHNICAL_DISCLAIMER));
    assert.equal(extractCheckoutId('ch_demo_123456'), 'ch_demo_123456');
    assert.equal(formatAllowance('team_pass_90d', 15000), '15,000 calls / 90 days');
    assert.ok(CREEM_SOLO_PASS_9_URL.includes('prod_34dKCEf27Tx4xWTisGufUx'));
    assert.ok(CREEM_TEAM_PASS_49_URL.includes('prod_1CENIyBiLdpYRZkObnGTce'));

    const root = path.resolve(import.meta.dirname, '..');
    const redline = new RegExp(['perm' + 'anent', 'life' + 'time', 'for' + 'ever', ['useaitools', 'me'].join('\\.'), 'pay' + 'pal', 'workers\\.dev', 'prod_4jslo', '5/day', '5 free', '\\u2014'].join('|'), 'i');
    for (const rel of ['package.json', 'README.md', 'CHANGELOG.md', 'action.yml', 'src/euDataActRules.js', 'src/extension.js', 'src/cli.js']) {
      const txt = fs.readFileSync(path.join(root, rel), 'utf8');
      assert.equal(redline.test(txt), false, `Redline hit in ${rel}`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
