import type { Report } from './grade.js';

const ICON = { pass: '✔', warn: '!', fail: '✘' } as const;

/** Plain-text report for terminals. */
export function formatReport(report: Report): string {
  const lines = [
    `${report.finalUrl}  (HTTP ${report.status})`,
    `Grade ${report.grade}  ·  ${report.score}/100`,
    '',
  ];
  const width = Math.max(...report.checks.map((c) => c.header.length));
  for (const c of report.checks) {
    lines.push(`  ${ICON[c.status]} ${c.header.padEnd(width)}  ${String(c.points).padStart(2)}/${c.max}  ${c.message}`);
  }
  if (report.notes.length > 0) lines.push('', ...report.notes.map((n) => `Note: ${n}`));
  return lines.join('\n');
}
