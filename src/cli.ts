#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { checkUrl, formatReport, isGrade, meetsGrade } from './check/index.js';

const USAGE = `Usage: astro-security-headers check <url> [options]

Fetches a deployed site and grades its security headers.

Options:
  --json            Print the report as JSON
  --min <grade>     Exit with code 1 if the grade is below this (A+, A, B, C, D, F)
  --timeout <ms>    Request timeout (default 10000)
  -h, --help        Show this help
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: 'boolean' },
      min: { type: 'string' },
      timeout: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  const [command, target] = positionals;
  if (values.help || command !== 'check' || !target) {
    process.stdout.write(USAGE);
    return values.help ? 0 : 2;
  }
  const min = values.min;
  if (min !== undefined && !isGrade(min)) {
    process.stderr.write(`Invalid --min "${min}". Use one of A+, A, B, C, D, F.\n`);
    return 2;
  }

  try {
    const report = await checkUrl(target, values.timeout ? { timeout: Number(values.timeout) } : {});
    process.stdout.write(`${values.json ? JSON.stringify(report, null, 2) : formatReport(report)}\n`);
    return min !== undefined && isGrade(min) && !meetsGrade(report.grade, min) ? 1 : 0;
  } catch (error) {
    process.stderr.write(`check failed: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
