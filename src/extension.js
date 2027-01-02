'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const {
  CREEM_SOLO_PASS_9_URL,
  CREEM_TEAM_PASS_49_URL,
  HOSTED_GATEWAY_MCP_URL,
  KEY_CLAIM_API_URL,
  KEY_CLAIM_URL,
  MANAGER_EXPENSE_NOTE,
  TECHNICAL_DISCLAIMER,
  buildMarkdownReport,
  buildSarifReport,
  extractCheckoutId,
  formatAllowance,
  isSupportedFile,
  scanFileContent,
  scanWorkspace,
  summarizeAudit,
} = require('./euDataActRules');

const SECRET_KEY_ID = 'euDataActLinter.bearerKey';
const WEB_TOOL_URL = 'https://tryouraitools.com/tools/eu-data-act-2027-cloud-switching-addendum-generator/?utm_source=vscode_mkt&utm_medium=ext&utm_campaign=eu_data_act_2027';
let promptedUpgrade = false;

async function claimKey(rawCheckoutId) {
  const checkoutId = extractCheckoutId(rawCheckoutId);
  if (!checkoutId) throw new Error('Invalid Creem checkout ID. Paste ch_... or a Bearer key.');
  const res = await fetch(KEY_CLAIM_API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ checkout_id: checkoutId }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok || !data?.apiKey) {
    throw new Error(`Activation failed (${data?.error || 'HTTP_' + res.status})`);
  }
  return {
    apiKey: String(data.apiKey),
    tier: String(data.tier || 'starter_pass'),
    monthlyQuota: Number(data.monthlyQuota || 0),
  };
}

class DataActItem extends vscode.TreeItem {
  constructor(label, description = '', command = undefined) {
    super(label, vscode.TreeItemCollapsibleState.None);
    this.description = description;
    this.command = command;
  }
}

class DataActTreeProvider {
  constructor() {
    this._emitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._emitter.event;
    this.lastAudit = null;
    this.hasKey = false;
  }
  refresh(audit, hasKey) {
    this.lastAudit = audit;
    this.hasKey = Boolean(hasKey);
    this._emitter.fire();
  }
  getTreeItem(el) { return el; }
  getChildren(el) {
    if (el) return [];
    const items = [
      new DataActItem(
        this.hasKey ? 'Tier: KEY SAVED' : 'Tier: FREE (Local + 2 live calls/day per IP)',
        this.hasKey ? 'Click to update key' : 'Unlock $9 Solo / $49 Team (zero auto-renew)',
        { command: this.hasKey ? 'euDataActLinter.activateKey' : 'euDataActLinter.openUpgrade', title: 'Manage Plan' },
      ),
      new DataActItem('Scan Workspace (Free Local)', 'OpenAPI, JSON, YAML & Terraform switching checks', {
        command: 'euDataActLinter.scanWorkspace', title: 'Scan Workspace',
      }),
      new DataActItem('Run Hosted Preflight (2 free calls/day per IP)', 'Sends config snippet only via einvoice-api', {
        command: 'euDataActLinter.verifyLiveGateway', title: 'Hosted Preflight',
      }),
      new DataActItem('Export SARIF 2.1.0 & PR Report', this.hasKey ? 'Writes .eu-data-act/' : 'Requires $9 Solo or $49 Team Pass', {
        command: 'euDataActLinter.exportSarifReport', title: 'Export SARIF',
      }),
    ];
    if (this.lastAudit) {
      const m = this.lastAudit.metrics;
      items.push(new DataActItem(`Summary: ${m.criticalCount} CRIT / ${m.highCount} HIGH / ${m.warnCount} WARN`, `${this.lastAudit.scannedFiles.length} file(s)`));
      for (const f of this.lastAudit.findings.slice(0, 30)) {
        const lineIdx = Math.max(0, (f.line || 1) - 1);
        items.push(new DataActItem(`[${f.severity}] ${f.code}`, `${f.article}: ${f.detail}`, f.filePath && fs.existsSync(f.filePath) ? {
          command: 'vscode.open',
          title: 'Open Finding',
          arguments: [vscode.Uri.file(f.filePath), { selection: new vscode.Range(lineIdx, 0, lineIdx, 0) }],
        } : undefined));
      }
    }
    return items;
  }
}

function publishDiagnostics(collection, audit) {
  collection.clear();
  const byFile = new Map();
  for (const f of audit.findings || []) {
    if (!f.filePath) continue;
    if (!byFile.has(f.filePath)) byFile.set(f.filePath, []);
    const lineIdx = Math.max(0, (f.line || 1) - 1);
    const sev = f.severity === 'CRITICAL' || f.severity === 'HIGH' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
    const d = new vscode.Diagnostic(new vscode.Range(lineIdx, 0, lineIdx, 120), `[${f.code} · ${f.article}] ${f.detail}`, sev);
    d.source = 'EU Data Act Linter';
    byFile.get(f.filePath).push(d);
  }
  for (const [fp, list] of byFile.entries()) collection.set(vscode.Uri.file(fp), list);
}

async function showUpgradePicker() {
  const pick = await vscode.window.showQuickPick(
    [
      { label: '30-Day Solo Pass ($9 one-time via Creem)', description: '1,000 live calls / 30 days, zero auto-renew, instant PDF/VAT receipt', url: CREEM_SOLO_PASS_9_URL },
      { label: '90-Day Team Pass ($49 one-time via Creem)', description: 'Up to 5 devs, 15,000 calls / 90 days, shared across 5 Track B gateways', url: CREEM_TEAM_PASS_49_URL },
      { label: 'Copy Manager Expense Note (PDF/VAT Receipt)', description: 'Copies a 2-line Slack/email expense request', action: 'expense' },
      { label: 'Claim Bearer Key Online', description: 'Verify Creem checkout_id in seconds', url: KEY_CLAIM_URL },
    ],
    { placeHolder: 'EU Data Act 2027 Linter - Hosted Preflight & SARIF Export (zero auto-renew)' },
  );
  if (pick?.action === 'expense') await vscode.commands.executeCommand('euDataActLinter.copyExpenseNote');
  else if (pick?.url) vscode.env.openExternal(vscode.Uri.parse(pick.url));
}

function activate(context) {
  const diagnostics = vscode.languages.createDiagnosticCollection('eu-data-act-switching-linter');
  const treeProvider = new DataActTreeProvider();
  vscode.window.registerTreeDataProvider('euDataActLinterView', treeProvider);
  context.subscriptions.push(diagnostics);

  async function runScan() {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath || '';
    let audit = root ? scanWorkspace(root) : summarizeAudit([], []);
    if (audit.scannedFiles.length === 0) {
      const doc = vscode.window.activeTextEditor?.document;
      if (doc?.uri?.scheme === 'file' && isSupportedFile(doc.uri.fsPath)) {
        audit = summarizeAudit([doc.uri.fsPath], scanFileContent(doc.uri.fsPath, doc.getText()).findings);
      }
    }
    const key = await context.secrets.get(SECRET_KEY_ID);
    publishDiagnostics(diagnostics, audit);
    treeProvider.refresh(audit, Boolean(key));
    return { audit, root, key };
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('euDataActLinter.scanWorkspace', async () => {
      const { audit, key } = await runScan();
      const m = audit.metrics;
      const msg = `EU Data Act 2027 Linter: ${m.criticalCount} CRIT / ${m.highCount} HIGH / ${m.warnCount} WARN across ${audit.scannedFiles.length} file(s). ${TECHNICAL_DISCLAIMER}`;
      if (!key && (m.criticalCount + m.highCount + m.warnCount) > 0 && !promptedUpgrade) {
        promptedUpgrade = true;
        const pick = await vscode.window.showInformationMessage(msg, 'Browser Free Score', 'Get $9 Solo (30d)', 'Get $49 Team (90d)');
        if (pick === 'Browser Free Score') vscode.env.openExternal(vscode.Uri.parse(WEB_TOOL_URL));
        else if (pick === 'Get $9 Solo (30d)') vscode.env.openExternal(vscode.Uri.parse(CREEM_SOLO_PASS_9_URL));
        else if (pick === 'Get $49 Team (90d)') vscode.env.openExternal(vscode.Uri.parse(CREEM_TEAM_PASS_49_URL));
      } else {
        vscode.window.showInformationMessage(msg);
      }
    }),
    vscode.commands.registerCommand('euDataActLinter.copyExpenseNote', async () => {
      await vscode.env.clipboard.writeText(MANAGER_EXPENSE_NOTE);
      vscode.window.showInformationMessage('Copied 2-line Manager Expense Note (Creem PDF/VAT receipt, zero auto-renew).');
    }),
    vscode.commands.registerCommand('euDataActLinter.openUpgrade', showUpgradePicker),
    vscode.commands.registerCommand('euDataActLinter.activateKey', async () => {
      const raw = await vscode.window.showInputBox({
        prompt: 'Paste your Creem Checkout ID (ch_...) or Bearer Key (hmg_...)',
        password: true,
        placeHolder: 'ch_... or hmg_...',
      });
      if (!raw?.trim()) return;
      const val = raw.trim();
      if (extractCheckoutId(val)) {
        try {
          const claimed = await claimKey(val);
          await context.secrets.store(SECRET_KEY_ID, claimed.apiKey);
          await runScan();
          vscode.window.showInformationMessage(`Activated (${claimed.tier.toUpperCase()} - ${formatAllowance(claimed.tier, claimed.monthlyQuota)}).`);
        } catch (err) {
          vscode.window.showErrorMessage(`Activation failed: ${err.message}`);
        }
        return;
      }
      await context.secrets.store(SECRET_KEY_ID, val);
      await runScan();
      vscode.window.showInformationMessage('Saved EU Data Act Linter Bearer key in IDE SecretStorage.');
    }),
    vscode.commands.registerCommand('euDataActLinter.verifyLiveGateway', async () => {
      const { audit, key } = await runScan();
      const target = audit.scannedFiles[0];
      if (!target) {
        vscode.window.showInformationMessage('Open an OpenAPI, switching manifest JSON/YAML, or Terraform file first.');
        return;
      }
      const snippet = fs.readFileSync(target, 'utf8').slice(0, 65000);
      const headers = { 'Content-Type': 'application/json' };
      if (key) headers.Authorization = `Bearer ${key}`;
      try {
        const res = await fetch(HOSTED_GATEWAY_MCP_URL, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'da-1',
            method: 'tools/call',
            params: { name: 'eu-data-act-switching-check', arguments: { fileName: path.basename(target), manifestText: snippet } },
          }),
        });
        if (res.status === 402 || res.status === 429) {
          const choice = await vscode.window.showWarningMessage(
            key
              ? 'Hosted request limited. Check your plan quota and reset time before retrying.'
              : 'Free calls unavailable for this IP (2 free calls/day per IP). Continue locally or unlock $9 30d Solo / $49 90d Team Pass (zero auto-renew).',
            'Get $9 Solo (30d)',
            'Get $49 Team (90d)',
            'Activate Key',
          );
          if (choice === 'Get $9 Solo (30d)') vscode.env.openExternal(vscode.Uri.parse(CREEM_SOLO_PASS_9_URL));
          else if (choice === 'Get $49 Team (90d)') vscode.env.openExternal(vscode.Uri.parse(CREEM_TEAM_PASS_49_URL));
          else if (choice === 'Activate Key') await vscode.commands.executeCommand('euDataActLinter.activateKey');
          return;
        }
        const payload = await res.json().catch(() => null);
        if (!res.ok || payload?.error) {
          vscode.window.showWarningMessage(`Hosted preflight unavailable (HTTP ${res.status}). Local static checks remain available.`);
          return;
        }
        vscode.window.showInformationMessage(`Hosted EU Data Act preflight completed (HTTP ${res.status}). ${TECHNICAL_DISCLAIMER}`);
      } catch (err) {
        vscode.window.showErrorMessage(`Hosted preflight error: ${err.message}`);
      }
    }),
    vscode.commands.registerCommand('euDataActLinter.exportSarifReport', async () => {
      const { audit, root, key } = await runScan();
      if (!key) {
        const choice = await vscode.window.showWarningMessage(
          'SARIF 2.1.0 & PR report export requires a $9 one-time 30d Solo Pass or $49 one-time 90d Team Pass.',
          'Get $9 Solo Pass (30d)',
          'View Plans',
          'Activate Key',
        );
        if (choice === 'Get $9 Solo Pass (30d)') vscode.env.openExternal(vscode.Uri.parse(CREEM_SOLO_PASS_9_URL));
        if (choice === 'View Plans') await showUpgradePicker();
        if (choice === 'Activate Key') await vscode.commands.executeCommand('euDataActLinter.activateKey');
        return;
      }
      if (!root) {
        vscode.window.showErrorMessage('Open a workspace folder before exporting reports.');
        return;
      }
      const outDir = path.join(root, '.eu-data-act');
      fs.mkdirSync(outDir, { recursive: true });
      const sarifPath = path.join(outDir, 'report.sarif.json');
      const mdPath = path.join(outDir, 'SWITCHING_REPORT.md');
      fs.writeFileSync(sarifPath, JSON.stringify(buildSarifReport(audit, root), null, 2), 'utf8');
      fs.writeFileSync(mdPath, buildMarkdownReport(audit), 'utf8');
      const doc = await vscode.workspace.openTextDocument(mdPath);
      await vscode.window.showTextDocument(doc);
      vscode.window.showInformationMessage('Exported .eu-data-act/report.sarif.json and SWITCHING_REPORT.md.');
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => { if (isSupportedFile(doc.uri.fsPath)) runScan(); }),
    vscode.window.onDidChangeActiveTextEditor((ed) => { if (ed?.document?.uri?.scheme === 'file' && isSupportedFile(ed.document.uri.fsPath)) runScan(); }),
  );

  runScan();
}

function deactivate() {}

module.exports = { activate, deactivate };
