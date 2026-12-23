export const EXIT_OK = 0;
export const EXIT_REGRESSION = 1;
export const EXIT_USAGE = 2;
export const EXIT_PREFLIGHT = 3;
export const EXIT_EXECUTION = 4;
export const EXIT_TIMEOUT = 124;

export type ExitCode =
  | typeof EXIT_OK
  | typeof EXIT_EXECUTION
  | typeof EXIT_USAGE
  | typeof EXIT_PREFLIGHT
  | typeof EXIT_REGRESSION
  | typeof EXIT_TIMEOUT;

export class EvalError extends Error {
  readonly exitCode: ExitCode;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: string,
    message: string,
    exitCode: ExitCode,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "EvalError";
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
  }
}

export function isEvalError(error: unknown): error is EvalError {
  return error instanceof EvalError;
}
