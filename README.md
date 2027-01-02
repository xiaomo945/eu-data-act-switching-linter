# EU Data Act 2027 Cloud-Switching & Egress Linter

> **Free Local Preflight** (files stay on disk) | **[Free Browser Score + $9 72h Web Pass](https://tryouraitools.com/tools/eu-data-act-2027-cloud-switching-addendum-generator/?utm_source=github&utm_medium=readme_top&utm_campaign=eu_data_act_2027)** | **[$9 30d Hosted MCP Solo (1,000 calls)](https://www.creem.io/product/prod_34dKCEf27Tx4xWTisGufUx)** · **[$49 90d Team Pass (5 devs, 15,000 calls)](https://www.creem.io/product/prod_1CENIyBiLdpYRZkObnGTce)** (one-time, zero auto-renew, shared across 5 Track B gateways; excludes `eu-trade-api.tryouraitools.com`) · **[Claim API Key](https://einvoice-api.tryouraitools.com/claim)**

![EU Data Act 2027 Cloud-Switching & Egress Linter](media/banner.png)

**[Install from Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=flyinghippo.eu-data-act-switching-linter)** · Quick Open: `ext install flyinghippo.eu-data-act-switching-linter`

```bash
code --install-extension flyinghippo.eu-data-act-switching-linter
```



Audit **OpenAPI, JSON, YAML, and Terraform** cloud-switching configurations ahead of the **January 12, 2027 EU Data Act switching & egress-fee ban** (Regulation (EU) 2023/2854, Chapter VI, Articles 25, 28, 29, 30).

> Technical schema/config conformance preflight only; not legal advice or regulatory certification under Regulation (EU) 2023/2854.

## Free Local Scan vs Optional Hosted Plans
- **Free Local Static Linter ($0)**: Unlimited local scans in VS Code, Cursor, Windsurf, VSCodium, and CI (`src/cli.js`).
- **Free Hosted Sandbox (`2 free calls/day per IP`)**: Optional live preflight check via [einvoice-api.tryouraitools.com/docs](https://einvoice-api.tryouraitools.com/docs) (`POST /mcp`). Registry/preflight calls share the IP allowance daily.
- **30-Day Solo Pass ($9 one-time, zero auto-renew)**: 1,000 live calls / 30 days + 1-click SARIF 2.1.0 & PR report export ([Get $9 Solo Pass](https://www.creem.io/product/prod_34dKCEf27Tx4xWTisGufUx)).
- **90-Day Team Pass ($49 one-time, zero auto-renew)**: Up to 5 devs, 15,000 calls / 90 days shared across 5 Track B MCP gateways ([Get $49 Team Pass](https://www.creem.io/product/prod_1CENIyBiLdpYRZkObnGTce)).
- **Claim API Key**: [einvoice-api.tryouraitools.com/claim](https://einvoice-api.tryouraitools.com/claim)
- **Browser Addendum Generator**: [tryouraitools.com/tools/eu-data-act-2027-cloud-switching-addendum-generator/](https://tryouraitools.com/tools/eu-data-act-2027-cloud-switching-addendum-generator/?utm_source=github&utm_medium=readme&utm_campaign=eu_data_act_2027)

## What It Flags
1. **`DA_ART29_EGRESS_FEE_PROHIBITED` (CRITICAL)**: Non-zero switching/egress/extraction fee (`Art. 25(1) / Art. 29`, prohibited from 2027-01-12).
2. **`DA_ART25_NOTICE_EXCEEDS_2_MONTHS` (HIGH)**: Notice period > 60 days (`Art. 25(2)(d)`).
3. **`DA_ART25_TRANSITION_EXCEEDS_30_DAYS` (HIGH)**: Transition period > 30 calendar days without documented technical extension justification (`Art. 25(2)(a)`).
4. **`DA_ART25_RETRIEVAL_BELOW_30_DAYS` (HIGH)**: Data retrieval window < 30 calendar days (`Art. 25(2)(g)`).
5. **`DA_ART30_MISSING_OPEN_EXPORT_FORMAT` (HIGH)**: Missing structured open format (`json`, `csv`, `parquet`, `xml`, etc.) or proprietary-only lock-in (`Art. 30`).
6. **`DA_ART30_INSECURE_EXPORT_ENDPOINT` (HIGH)**: Plaintext `http://` export/portability URL (`Art. 30`).
7. **`DA_ART25_MISSING_EXPORT_SCOPE` / `DA_ART28_MISSING_EXIT_TRANSPARENCY` / `DA_IAC_EXPORT_LOCK_REVIEW` (WARN)**.

## Local Test & Package
```bash
npm test
npm run package
```

## Feedback & Reviews

Found a real issue caught before CI or production? Please [leave a quick review on VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=flyinghippo.eu-data-act-switching-linter&ssr=false#review-details) (or open a GitHub issue) so we can prioritize new checks.
