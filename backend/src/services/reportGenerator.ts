import { ReconciliationReport } from '../types/reconciliation.js';
import { formatMinor } from '../utils/money.js';

export function generateMarkdownReport(report: ReconciliationReport): string {
  const lines: string[] = [];

  lines.push('# Payment Reconciliation Report');
  lines.push('');
  lines.push(`**Generated:** ${report.generatedAt}`);
  if (report.uploadedFiles) {
    lines.push(
      `**Source files:** \`${report.uploadedFiles.orders}\`, \`${report.uploadedFiles.stripeEvents}\`, \`${report.uploadedFiles.bankSettlements}\``,
    );
  }
  const period = coveredPeriod(report);
  if (period) lines.push(`**Period Covered:** ${period}`);
  lines.push('');
  lines.push('---');
  lines.push('');
  lines.push('## 1. Executive Summary');
  lines.push('');
  const names = report.uploadedFiles ?? {
    orders: 'orders.csv',
    stripeEvents: 'stripe_events.jsonl',
    bankSettlements: 'bank_settlements.csv',
  };
  lines.push(
    `We reconciled **${report.inputStats.ordersTotalRows} orders** from \`${names.orders}\`, **${report.inputStats.stripeRawLines} webhook lines** (**${report.inputStats.stripeUniqueEvents} unique events** after deduplicating ${report.inputStats.stripeDuplicateWebhooksDeduplicated} at-least-once retries) from \`${names.stripeEvents}\`, and **${report.inputStats.bankTotalRows} bank payout lines** from \`${names.bankSettlements}\`.`,
  );
  lines.push('');
  lines.push(
    `- **Cleanly Matched Orders:** ${report.orderSummary.matchedClean} / ${report.orderSummary.totalOrdersEvaluated} (${report.orderSummary.reconciliationRatePct}%)`,
  );
  lines.push(
    `- **Orders with Discrepancies / Missing / Duplicate / Orphan:** ${report.orderSummary.totalOrdersEvaluated - report.orderSummary.matchedClean}`,
  );
  lines.push(
    `- **Payouts Matched to Bank:** ${report.payoutSummary.matchedPayouts} / ${report.payoutSummary.totalExpectedPayouts} (${report.payoutSummary.discrepantPayouts} discrepant)`,
  );
  lines.push(`- **Total Discrepancies Found:** ${report.discrepancies.length}`);
  lines.push('');
  lines.push('## 2. Financial Exposure Summary by Currency');
  lines.push('');
  lines.push(
    '| Currency | Orders (Paid Gross) | Stripe Charges (Gross) | Stripe Fees (Actual / Contracted) | Refunds | Disputes + Fees | Expected Payouts | Actual Bank Settled | Discrepancy Exposure |',
  );
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const c of report.currencySummaries) {
    lines.push(
      `| ${c.currency} | ${formatMinor(c.ordersPaidGrossMinor, c.currency)} | ${formatMinor(c.stripeChargesGrossMinor, c.currency)} | ${formatMinor(c.stripeFeesActualMinor, c.currency)} / ${formatMinor(c.stripeFeesContractedMinor, c.currency)} | ${formatMinor(c.stripeRefundsMinor, c.currency)} | ${formatMinor(c.stripeDisputesAndFeesMinor, c.currency)} | ${formatMinor(c.expectedPayoutTotalMinor, c.currency)} | ${formatMinor(c.actualBankTotalMinor, c.currency)} | **${formatMinor(c.netExposureMinor, c.currency)}** (${c.discrepancyCount}) |`,
    );
  }
  lines.push('');
  lines.push('## 3. Data Quality & Normalization Observations');
  lines.push('');
  if (report.normalizationObservations.length === 0) {
    lines.push('No normalization anomalies detected.');
  } else {
    for (const obs of report.normalizationObservations) {
      lines.push(`- **${obs.type}** (${obs.count}x): ${obs.note}`);
      if (obs.examples.length > 0) {
        lines.push(`  - Examples: ${obs.examples.map((e) => `\`${e}\``).join(', ')}`);
      }
    }
  }
  lines.push('');
  lines.push('## 4. Detailed Discrepancies & Recommended Actions');
  lines.push('');
  lines.push(
    '| ID | Category | Type | Currency | Exposure | IDs Involved | Explanation | Recommended Action |',
  );
  lines.push('| --- | --- | --- | --- | ---: | --- | --- | --- |');
  for (const d of report.discrepancies) {
    const idParts: string[] = [];
    if (d.ids.orderId) idParts.push(d.ids.orderId);
    if (d.ids.bankReferences?.length) idParts.push(d.ids.bankReferences.join(', '));
    if (d.ids.payoutUtcDate) idParts.push(`UTC ${d.ids.payoutUtcDate}`);
    const safeExp = d.explanation.replace(/\|/g, '\\|');
    const safeAct = d.recommendedAction.replace(/\|/g, '\\|');
    lines.push(
      `| ${d.id} | ${d.category} | \`${d.type}\` | ${d.currency} | ${formatMinor(d.exposureMinor, d.currency)} | ${idParts.join(' / ')} | ${safeExp} | ${safeAct} |`,
    );
  }
  lines.push('');
  lines.push('## 5. Payout-to-Bank Discrepancies');
  lines.push('');
  const badPayouts = report.payoutResults.filter((p) => p.status !== 'matched');
  if (badPayouts.length === 0) {
    lines.push('All expected daily payouts matched bank settlement lines.');
  } else {
    for (const p of badPayouts) {
      lines.push(
        `- **${p.expectedValueDate} (${p.currency}, UTC activity ${p.utcActivityDate})** — \`${p.status}\`: Expected ${formatMinor(p.expectedPayoutMinor, p.currency)}, Bank settled ${formatMinor(p.actualBankTotalMinor, p.currency)} (diff ${formatMinor(p.differenceMinor, p.currency)}).`,
      );
    }
  }
  lines.push('');
  return lines.join('\n');
}


/** Period derived from the data itself: order/event activity dates and the last bank value date. */
function coveredPeriod(report: ReconciliationReport): string | null {
  const activity: string[] = [];
  for (const r of report.orderResults) {
    if (r.order) activity.push(r.order.createdAtUtc.slice(0, 10));
    for (const e of r.events) activity.push(e.utcDate);
  }
  const bankDates = report.payoutResults.flatMap((p) => p.bankLines.map((b) => b.valueDate));
  if (activity.length === 0 && bankDates.length === 0) return null;
  activity.sort();
  bankDates.sort();
  const parts: string[] = [];
  if (activity.length > 0) parts.push(`${activity[0]} to ${activity[activity.length - 1]} (UTC activity)`);
  if (bankDates.length > 0) parts.push(`bank settlements through ${bankDates[bankDates.length - 1]}`);
  return parts.join(', ');
}
