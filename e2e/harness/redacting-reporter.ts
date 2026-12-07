import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult } from '@playwright/test/reporter';

import { readLocalValues } from './config';
import { printLine } from './print';
import { createRunRedactor } from './run-secrets';

/** Prints test status and redacted errors only; no attachments, steps or stdout. */
export default class RedactingReporter implements Reporter {
  private failed = 0;

  private passed = 0;

  private skipped = 0;

  onBegin(_config: FullConfig, suite: Suite) {
    const projects = new Set(suite.suites.map((project) => project.title));

    const shouldWarn = (() => {
      try {
        return projects.has('stage') && readLocalValues().E2E_IGNORE_HTTPS_ERRORS?.trim() === 'true';
      } catch {
        return false;
      }
    })();

    if (shouldWarn) {
      printLine('WARNING: E2E_IGNORE_HTTPS_ERRORS is on, the browser does not check the web-app certificate.');
    }
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const redact = createRunRedactor();
    const title = test.titlePath().slice(1).join(' > ');

    if (result.status === 'passed') {
      this.passed += 1;
      printLine(`  ok    ${title} (${result.duration} ms)`);

      return;
    }

    if (result.status === 'skipped') {
      this.skipped += 1;

      const reason = result.annotations.map((note) => note.description ?? note.type).join('; ');

      printLine(reason ? `  skip  ${title}: ${redact(reason)}` : `  skip  ${title}`);

      return;
    }

    this.failed += 1;
    printLine(`  FAIL  ${title}`);

    for (const error of result.errors) {
      printLine(redact(`        ${(error.message ?? error.value ?? 'unknown error').split('\n').slice(0, 12).join('\n        ')}`));
    }
  }

  onError(error: TestError) {
    printLine(
      createRunRedactor()(`  ERROR ${(error.message ?? error.value ?? 'unknown error').split('\n').slice(0, 12).join('\n        ')}`),
    );
  }

  onEnd(result: FullResult) {
    printLine(`${result.status}: ${this.passed} passed, ${this.failed} failed, ${this.skipped} skipped`);
  }

  printsToStdio() {
    return true;
  }
}
