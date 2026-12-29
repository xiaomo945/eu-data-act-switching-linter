'use strict';

const fs = require('node:fs');
const path = require('node:path');

const HOSTED_GATEWAY_MCP_URL = 'https://einvoice-api.tryouraitools.com/mcp';
const HOSTED_SARIF_EXPORT_URL = 'https://einvoice-api.tryouraitools.com/v1/export/eu-data-act-sarif';
const KEY_CLAIM_URL = 'https://einvoice-api.tryouraitools.com/claim';
const KEY_CLAIM_API_URL = 'https://einvoice-api.tryouraitools.com/v1/keys/claim';
const CREEM_SOLO_PASS_9_URL = 'https://www.creem.io/product/prod_34dKCEf27Tx4xWTisGufUx';
const CREEM_TEAM_PASS_49_URL = 'https://www.creem.io/product/prod_1CENIyBiLdpYRZkObnGTce';
const WEB_GENERATOR_URL =
  'https://tryouraitools.com/tools/eu-data-act-2027-cloud-switching-addendum-generator/?utm_source=openvsx&utm_medium=ext&utm_campaign=eu_data_act_2027';

const TECHNICAL_DISCLAIMER =
  'Technical schema/config conformance preflight only; not legal advice or regulatory certification under Regulation (EU) 2023/2854.';

const MANAGER_EXPENSE_NOTE =
  'Quick compliance tooling request: We are auditing cloud-switching configs and OpenAPI export specs ahead of the Jan 12, 2027 EU Data Act egress-fee ban (Reg 2023/2854). Can I expense the $9 one-time 30d Solo Pass (1,000 live calls) or $49 one-time 90d Team Pass (up to 5 devs, 15,000 calls, zero auto-renew)? Instant PDF/VAT receipt via Creem included.';

const OPEN_FORMATS = new Set([
  'json', 'jsonl', 'ndjson', 'csv', 'tsv', 'parquet', 'avro', 'orc', 'xml', 'sql', 'sqlite',
  'yaml', 'yml', 'openapi', 'tar', 'gzip', 'zip', 'pdf', 'html', 'markdown', 'md', 'ics', 'vcard',
]);

const PROPRIETARY_FORMAT_RX = /\b(proprietary|custom-binary|closed-format|vendor-locked|encrypted-vendor-only)\b/i;
const EGRESS_FEE_LINE_RX = /(?:egress[_-]?fee|switching[_-]?fee|exit[_-]?fee|extraction[_-]?(?:fee|charge)|data[_-]?export[_-]?fee)\s*["']?\s*[:=]\s*["']?(\$|\u20ac|\u00a3|usd|eur|gbp)?\s*([0-9]+(?:\.[0-9]+)?)/i;
const NON_LOCAL_HTTP_RX = /http:\/\/(?!(?:localhost|127\.0\.0\.1)(?:[:/"'\s]|$))[^\s"'<>]+/i;
const NOTICE_DAYS_RX = /(?:notice[_-]?period[_-]?days|switching[_-]?notice[_-]?days|noticeDays)\s*["']?\s*[:=]\s*([0-9]+)/i;
const TRANSITION_DAYS_RX = /(?:transition[_-]?period[_-]?days|transitionDays|migration[_-]?days)\s*["']?\s*[:=]\s*([0-9]+)/i;
const RETRIEVAL_DAYS_RX = /(?:retrieval[_-]?window[_-]?days|data[_-]?retrieval[_-]?days|retrievalDays)\s*["']?\s*[:=]\s*([0-9]+)/i;

function isSupportedFile(filePath) {
  const base = path.basename(String(filePath || '')).toLowerCase();
  if (base.endsWith('.tf') || base.endsWith('.tfvars')) return true;
  if (base === 'openapi.json' || base === 'openapi.yaml' || base === 'openapi.yml') return true;
  if (/(data[-_]?act|switching|egress|portability)/i.test(base) && /\.(json|ya?ml|toml|md)$/i.test(base)) {
    return true;
  }
  return false;
}

function lineOf(text, idx) {
  let line = 1;
  const lim = Math.min(Math.max(0, idx), text.length);
  for (let i = 0; i < lim; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function findLineByRegex(text, rx) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (rx.test(lines[i])) return i + 1;
  }
  return 1;
}

function extractCheckoutId(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;
  if (/^ch_[a-zA-Z0-9_-]{6,120}$/.test(trimmed)) return trimmed;
  const q = trimmed.match(/[?&]checkout_?id=(ch_[a-zA-Z0-9_-]{6,120})/i);
  if (q) return q[1];
  const p = trimmed.match(/\/(ch_[a-zA-Z0-9_-]{6,120})(?:[/?#]|$)/);
  if (p) return p[1];
  return null;
}

function formatAllowance(tier, count) {
  const term = { starter_pass: '30 days', team_pass_90d: '90 days' }[tier] || 'month';
  return Number.isSafeInteger(count) && count > 0 ? `${count.toLocaleString('en-US')} calls / ${term}` : 'see plan limits';
}

function inspectStructuredManifest(obj, filePath, rawText, findings, { effectiveDate = '2027-01-12' } = {}) {
  const da = obj['x-eu-data-act'] || obj.euDataAct || obj.switching || obj;
  const feeVal = Number(
    da.egressFeeUsd ?? da.egressFeeEur ?? da.egress_fee ?? da.switchingFee ?? da.switching_fee ?? da.exit_fee ?? NaN,
  );
  if (Number.isFinite(feeVal) && feeVal > 0) {
    findings.push({
      code: 'DA_ART29_EGRESS_FEE_PROHIBITED',
      severity: 'CRITICAL',
      article: 'Art. 25(1) / Art. 29',
      filePath,
      line: findLineByRegex(rawText, /egress|switching|exit/i),
      target: String(feeVal),
      detail: `Switching/egress fee (${feeVal}) must be 0 from 2027-01-12 under EU Data Act Reg (EU) 2023/2854 (checked for ${effectiveDate}).`,
      fixHint: 'Set egress/switching/extraction charges to 0 before 2027-01-12 and document fee removal in switching terms.',
    });
  }

  const noticeDays = Number(da.noticePeriodDays ?? da.notice_period_days ?? da.switchingNoticeDays ?? NaN);
  if (Number.isFinite(noticeDays) && noticeDays > 60) {
    findings.push({
      code: 'DA_ART25_NOTICE_EXCEEDS_2_MONTHS',
      severity: 'HIGH',
      article: 'Art. 25(2)(d)',
      filePath,
      line: findLineByRegex(rawText, /notice/i),
      target: `${noticeDays}d`,
      detail: `Switching notice period (${noticeDays} days) exceeds the 2-month statutory maximum (~60 days).`,
      fixHint: 'Reduce noticePeriodDays to <= 60 (maximum 2 months).',
    });
  }

  const transitionDays = Number(da.transitionPeriodDays ?? da.transition_period_days ?? da.migrationDays ?? NaN);
  if (Number.isFinite(transitionDays) && transitionDays > 30 && !da.technicalExtensionJustification) {
    findings.push({
      code: 'DA_ART25_TRANSITION_EXCEEDS_30_DAYS',
      severity: 'HIGH',
      article: 'Art. 25(2)(a)',
      filePath,
      line: findLineByRegex(rawText, /transition|migration/i),
      target: `${transitionDays}d`,
      detail: `Transition period (${transitionDays} days) exceeds 30 calendar days without technicalExtensionJustification.`,
      fixHint: 'Target <= 30 calendar days or document objective technical unfeasibility (max 7 months extension notice).',
    });
  }

  const retrievalDays = Number(da.retrievalWindowDays ?? da.retrieval_window_days ?? da.dataRetrievalDays ?? NaN);
  if (Number.isFinite(retrievalDays) && retrievalDays < 30) {
    findings.push({
      code: 'DA_ART25_RETRIEVAL_BELOW_30_DAYS',
      severity: 'HIGH',
      article: 'Art. 25(2)(g)',
      filePath,
      line: findLineByRegex(rawText, /retrieval/i),
      target: `${retrievalDays}d`,
      detail: `Data retrieval window (${retrievalDays} days) is below the 30-calendar-day minimum after switching notice.`,
      fixHint: 'Increase retrievalWindowDays to >= 30.',
    });
  }

  const rawFormats = da.exportFormats ?? da.export_formats ?? null;
  if (Array.isArray(rawFormats)) {
    const clean = rawFormats.map((f) => String(f || '').trim().toLowerCase()).filter(Boolean);
    const hasOpen = clean.some((f) => OPEN_FORMATS.has(f));
    const hasClosed = clean.some((f) => PROPRIETARY_FORMAT_RX.test(f));
    if (clean.length === 0 || (!hasOpen && hasClosed) || !hasOpen) {
      findings.push({
        code: 'DA_ART30_MISSING_OPEN_EXPORT_FORMAT',
        severity: 'HIGH',
        article: 'Art. 30',
        filePath,
        line: findLineByRegex(rawText, /export[_-]?formats/i),
        target: clean.join(',') || 'empty',
        detail: 'Switching manifest lacks a recognized structured, commonly used, machine-readable open export format (e.g. JSON, CSV, Parquet, XML).',
        fixHint: 'Declare at least one open format such as ["json", "csv", "parquet"].',
      });
    }
  } else if (/(data[-_]?act|switching|portability)/i.test(path.basename(filePath))) {
    findings.push({
      code: 'DA_ART30_MISSING_OPEN_EXPORT_FORMAT',
      severity: 'HIGH',
      article: 'Art. 30',
      filePath,
      line: 1,
      target: 'exportFormats',
      detail: 'Dedicated switching manifest omits exportFormats declaration.',
      fixHint: 'Add exportFormats: ["json", "csv"] or documented open API schema.',
    });
  }

  const categories = da.exportableDataCategories ?? da.exportable_data_categories;
  if (/(data[-_]?act|switching|portability)/i.test(path.basename(filePath)) && (!Array.isArray(categories) || categories.length === 0)) {
    findings.push({
      code: 'DA_ART25_MISSING_EXPORT_SCOPE',
      severity: 'WARN',
      article: 'Art. 25(2)(b)-(c)',
      filePath,
      line: 1,
      target: 'exportableDataCategories',
      detail: 'Manifest omits explicit list of exportable data and digital asset categories.',
      fixHint: 'Enumerate exportable customer data, metadata, and any IP/trade-secret exclusions.',
    });
  }

  if (obj.openapi && !obj['x-eu-data-act'] && !da.switchingDocsUrl && !da.switching_docs_url) {
    findings.push({
      code: 'DA_ART28_MISSING_EXIT_TRANSPARENCY',
      severity: 'WARN',
      article: 'Art. 28',
      filePath,
      line: 1,
      target: 'x-eu-data-act',
      detail: 'OpenAPI spec omits x-eu-data-act metadata or switchingDocsUrl transparency reference.',
      fixHint: 'Add x-eu-data-act block referencing egressFeeEur: 0, open export endpoint, and docs URL.',
    });
  }
}

function scanTextLines(filePath, text, findings) {
  const lines = String(text || '').split(/\r?\n/);
  lines.forEach((line, i) => {
    const lineNum = i + 1;
    const feeMatch = EGRESS_FEE_LINE_RX.exec(line);
    if (feeMatch && Number(feeMatch[2]) > 0) {
      findings.push({
        code: 'DA_ART29_EGRESS_FEE_PROHIBITED',
        severity: 'CRITICAL',
        article: 'Art. 25(1) / Art. 29',
        filePath,
        line: lineNum,
        target: feeMatch[0].slice(0, 60),
        detail: `Non-zero egress/switching charge (${feeMatch[2]}) flagged ahead of the 2027-01-12 EU Data Act ban.`,
        fixHint: 'Set switching/egress charge to 0 and remove customer exit fees.',
      });
    }
    const httpMatch = NON_LOCAL_HTTP_RX.exec(line);
    if (httpMatch && /(export|switch|egress|portab|backup|dump)/i.test(line)) {
      findings.push({
        code: 'DA_ART30_INSECURE_EXPORT_ENDPOINT',
        severity: 'HIGH',
        article: 'Art. 30',
        filePath,
        line: lineNum,
        target: httpMatch[0].slice(0, 80),
        detail: 'Plaintext http:// export/portability endpoint detected. Use HTTPS for data switching interfaces.',
        fixHint: 'Switch export endpoint scheme from http:// to https://.',
      });
    }
    const nMatch = NOTICE_DAYS_RX.exec(line);
    if (nMatch && Number(nMatch[1]) > 60) {
      findings.push({
        code: 'DA_ART25_NOTICE_EXCEEDS_2_MONTHS',
        severity: 'HIGH',
        article: 'Art. 25(2)(d)',
        filePath,
        line: lineNum,
        target: `${nMatch[1]}d`,
        detail: `Notice period (${nMatch[1]} days) exceeds 2 months (~60 days).`,
        fixHint: 'Set notice period <= 60 days.',
      });
    }
    const tMatch = TRANSITION_DAYS_RX.exec(line);
    if (tMatch && Number(tMatch[1]) > 30) {
      findings.push({
        code: 'DA_ART25_TRANSITION_EXCEEDS_30_DAYS',
        severity: 'HIGH',
        article: 'Art. 25(2)(a)',
        filePath,
        line: lineNum,
        target: `${tMatch[1]}d`,
        detail: `Transition period (${tMatch[1]} days) exceeds 30 calendar days.`,
        fixHint: 'Set transition period <= 30 days or record technical extension justification.',
      });
    }
    const rMatch = RETRIEVAL_DAYS_RX.exec(line);
    if (rMatch && Number(rMatch[1]) < 30) {
      findings.push({
        code: 'DA_ART25_RETRIEVAL_BELOW_30_DAYS',
        severity: 'HIGH',
        article: 'Art. 25(2)(g)',
        filePath,
        line: lineNum,
        target: `${rMatch[1]}d`,
        detail: `Retrieval window (${rMatch[1]} days) is shorter than 30 calendar days.`,
        fixHint: 'Set retrieval window >= 30 days.',
      });
    }
    if (/prevent_destroy\s*=\s*true/i.test(line) && /(export|switch|customer|tenant|archive)/i.test(text)) {
      findings.push({
        code: 'DA_IAC_EXPORT_LOCK_REVIEW',
        severity: 'WARN',
        article: 'Art. 25(2)(g) / Art. 30',
        filePath,
        line: lineNum,
        target: 'prevent_destroy=true',
        detail: 'Terraform prevent_destroy=true found near export/tenant resources. Confirm post-switch deletion and 30-day retrieval workflow.',
        fixHint: 'Document customer retrieval and post-switch erasure procedure in switching runbook.',
      });
    }
  });
}

function dedupeFindings(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.filePath}:${f.line}:${f.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function scanFileContent(filePath, content, options = {}) {
  const text = String(content || '');
  const findings = [];
  const lower = String(filePath || '').toLowerCase();

  if (lower.endsWith('.json')) {
    try {
      const obj = JSON.parse(text);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        inspectStructuredManifest(obj, filePath, text, findings, options);
      }
    } catch {
      findings.push({
        code: 'DA_JSON_PARSE_ERROR',
        severity: 'HIGH',
        article: 'Schema',
        filePath,
        line: 1,
        target: path.basename(filePath),
        detail: 'Invalid JSON syntax in EU Data Act / OpenAPI manifest.',
        fixHint: 'Fix JSON syntax before running switching checks.',
      });
    }
  } else {
    scanTextLines(filePath, text, findings);
    if (lower.includes('openapi') && !/x-eu-data-act|switchingDocsUrl|switching_docs_url/i.test(text)) {
      findings.push({
        code: 'DA_ART28_MISSING_EXIT_TRANSPARENCY',
        severity: 'WARN',
        article: 'Art. 28',
        filePath,
        line: 1,
        target: 'x-eu-data-act',
        detail: 'OpenAPI YAML omits x-eu-data-act transparency metadata.',
        fixHint: 'Add x-eu-data-act metadata declaring egressFeeEur: 0 and export format/endpoint.',
      });
    }
  }

  return { findings: dedupeFindings(findings) };
}

function walkWorkspace(rootDir, maxDepth = 3, depth = 0, out = []) {
  if (!rootDir || depth > maxDepth || !fs.existsSync(rootDir)) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (['node_modules', '.git', 'dist', 'build', '.terraform', '.venv'].includes(ent.name)) continue;
    const full = path.join(rootDir, ent.name);
    if (ent.isDirectory()) walkWorkspace(full, maxDepth, depth + 1, out);
    else if (ent.isFile() && isSupportedFile(full)) out.push(full);
  }
  return out;
}

function scanWorkspace(rootDir, options = {}) {
  const files = walkWorkspace(rootDir);
  const findings = [];
  for (const fp of files) {
    try {
      const content = fs.readFileSync(fp, 'utf8');
      findings.push(...scanFileContent(fp, content, options).findings);
    } catch {}
  }
  return summarizeAudit(files, findings);
}

function summarizeAudit(scannedFiles, findings) {
  return {
    standard: 'EU Data Act (Regulation (EU) 2023/2854) Chapter VI Cloud Switching',
    effectiveBanDate: '2027-01-12',
    disclaimer: TECHNICAL_DISCLAIMER,
    scannedFiles,
    findings,
    metrics: {
      criticalCount: findings.filter((f) => f.severity === 'CRITICAL').length,
      highCount: findings.filter((f) => f.severity === 'HIGH').length,
      warnCount: findings.filter((f) => f.severity === 'WARN').length,
    },
  };
}

function buildSarifReport(audit, rootDir = '') {
  const pkgVersion = require('../package.json').version;
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'EU Data Act 2027 Cloud-Switching & Egress Linter',
            version: pkgVersion,
            informationUri: WEB_GENERATOR_URL,
          },
        },
        results: (audit.findings || []).map((f) => ({
          ruleId: f.code,
          level: f.severity === 'CRITICAL' || f.severity === 'HIGH' ? 'error' : 'warning',
          message: { text: `[${f.article}] ${f.detail}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: rootDir && f.filePath ? path.relative(rootDir, f.filePath).replace(/\\/g, '/') : f.filePath || 'workspace',
                },
                region: { startLine: Math.max(1, Number(f.line || 1)) },
              },
            },
          ],
        })),
      },
    ],
  };
}

function buildMarkdownReport(audit) {
  const m = audit.metrics;
  const rows = (audit.findings || []).map(
    (f) => `| ${f.severity} | \`${f.code}\` | ${f.article} | ${path.basename(f.filePath || 'workspace')}:${f.line || 1} | ${f.detail} |`,
  );
  return [
    '# EU Data Act 2027 Cloud-Switching Preflight Report',
    '',
    `- **Effective Switching-Fee Ban Date**: ${audit.effectiveBanDate}`,
    `- **Scanned Files**: ${audit.scannedFiles.length}`,
    `- **Findings**: ${m.criticalCount} CRITICAL | ${m.highCount} HIGH | ${m.warnCount} WARN`,
    '',
    rows.length === 0
      ? 'No EU Data Act Chapter VI switching or egress issues detected by local static rules.'
      : ['| Severity | Rule | Article | Location | Detail |', '| :--- | :--- | :--- | :--- | :--- |', ...rows].join('\n'),
    '',
    `> ${TECHNICAL_DISCLAIMER}`,
    '',
    `- **Addendum Generator**: ${WEB_GENERATOR_URL}`,
    `- **30-Day Solo Pass ($9 one-time, zero auto-renew)**: ${CREEM_SOLO_PASS_9_URL}`,
    `- **90-Day Team Pass ($49 one-time, up to 5 devs, 15,000 calls, zero auto-renew)**: ${CREEM_TEAM_PASS_49_URL}`,
    `- **Claim API Key**: ${KEY_CLAIM_URL}`,
    '',
  ].join('\n');
}

module.exports = {
  HOSTED_GATEWAY_MCP_URL,
  HOSTED_SARIF_EXPORT_URL,
  KEY_CLAIM_URL,
  KEY_CLAIM_API_URL,
  CREEM_SOLO_PASS_9_URL,
  CREEM_TEAM_PASS_49_URL,
  WEB_GENERATOR_URL,
  TECHNICAL_DISCLAIMER,
  MANAGER_EXPENSE_NOTE,
  isSupportedFile,
  lineOf,
  extractCheckoutId,
  formatAllowance,
  scanFileContent,
  scanWorkspace,
  summarizeAudit,
  buildSarifReport,
  buildMarkdownReport,
};
