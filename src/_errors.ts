import { ChalkErrorData } from "./_interface";

interface ChalkErrorExtra {
  httpStatus?: number;
  httpStatusText?: string;
  info?: ChalkErrorData[];
}

export class ChalkError extends Error {
  public httpStatus: number | undefined;
  public httpStatusText: string | undefined;
  public info: ChalkErrorData[];

  constructor(message: string, extra: ChalkErrorExtra = {}) {
    super(message);
    this.name = ChalkError.name;
    this.httpStatus = extra.httpStatus;
    this.httpStatusText = extra.httpStatusText;
    this.info = extra.info ?? [];
  }
}

export function isChalkError(error: unknown): error is ChalkError {
  return error instanceof ChalkError;
}

const engineStartupHint =
  "The query engine is temporarily unavailable. It may be scaling back up after a period of inactivity. Retry your query in a few seconds.";

export function onlineQueryMessage(
  details: string,
  fallback = details
): string {
  const bytes = new TextEncoder().encode(details.slice(0, 512));
  const prefix = new TextDecoder().decode(bytes.subarray(0, 512)).toLowerCase();
  if (prefix.includes(engineStartupHint.toLowerCase())) return details;
  if (
    prefix.includes("upstream connect error") ||
    prefix.includes("no healthy upstream")
  ) {
    return engineStartupHint + " " + details;
  }
  return fallback;
}
