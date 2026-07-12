/**
 * Error raised for any recoverable analysis or usage failure. The CLI maps these
 * to exit code 2 and prints {@link AnalysisError.message} without a stack trace.
 */
export class AnalysisError extends Error {
  /** Optional actionable hint printed on a second line. */
  readonly hint?: string;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = 'AnalysisError';
    this.hint = hint;
  }
}

/** True for errors the CLI should present as clean messages rather than crashes. */
export function isKnownError(err: unknown): err is Error {
  return err instanceof Error;
}
