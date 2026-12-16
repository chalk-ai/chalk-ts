import { ChalkError } from "../_errors";
import { CredentialsHolder } from "../_services/_credentials";
import { ChalkHTTPService, retryQuery } from "../_services/_http";

describe("direct query retries", () => {
  it.each([
    ["https://engine.test", "no healthy upstream", 2],
    ["https://redirect.test", "no healthy upstream", 1],
    ["https://api.test:443", "no healthy upstream", 1],
    ["https://engine.test", "unavailable", 1],
  ] as const)("HTTP %s %s", async (baseUrl, message, attempts) => {
    const fetch = jest
      .fn()
      .mockResolvedValueOnce({
        status: 503,
        redirected: baseUrl.includes("redirect"),
        text: async () => message,
      })
      .mockResolvedValue({ status: 200, json: async () => ({ data: [] }) });
    const service = new ChalkHTTPService(fetch);
    const credentials = new CredentialsHolder(
      { apiServer: "https://api.test" } as any,
      service
    );
    jest.spyOn(credentials, "get").mockResolvedValue({
      access_token: "test",
      token_type: "Bearer",
      expires_in: 600,
    });
    const query = service.v1_query_online({
      baseUrl,
      credentials,
      body: {} as any,
    });
    if (attempts === 1) await expect(query).rejects.toThrow(message);
    else await expect(query).resolves.toEqual({ data: [] });
    expect(fetch).toHaveBeenCalledTimes(attempts);
  });

  it.each([
    [true, 14, 1000, 2],
    [false, 14, 1000, 1],
    [true, 14, 100, 1],
    [true, 13, 1000, 1],
  ] as const)(
    "gRPC direct=%s code=%s timeout=%s",
    async (direct, httpStatus, timeout, attempts) => {
      const error = new ChalkError("RPC", {
        httpStatus,
        httpStatusText: "Upstream connect error",
      });
      const send = jest
        .fn()
        .mockRejectedValueOnce(error)
        .mockResolvedValue("ok");
      const query = retryQuery(send, 14, () => direct, timeout);
      if (attempts === 1) await expect(query).rejects.toBe(error);
      else await expect(query).resolves.toBe("ok");
      expect(send).toHaveBeenCalledTimes(attempts);
    }
  );
});
