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

export function onlineQueryMessage(details: string): string {
  const bytes = new TextEncoder().encode(details.slice(0, 512));
  const prefix = new TextDecoder().decode(bytes.subarray(0, 512)).toLowerCase();
  if (
    prefix.includes("upstream connect error") ||
    prefix.includes("no healthy upstream")
  ) {
    return "This query engine is scaling up from zero. Please retry in a moment.";
  }
  if (details.trimStart().startsWith("{")) {
    try {
      const body = JSON.parse(details);
      const message = body.detail ?? body.message;
      if (typeof message === "string" && message) return message;
    } catch {
      // Keep the original response if it isn't JSON.
    }
  }
  return details;
}
