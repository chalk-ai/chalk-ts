import { onlineQueryMessage } from "../_errors";
import { ChalkHTTPService } from "../_services/_http";
import { CredentialsHolder } from "../_services/_credentials";

it.each([
  [503, "NO HEALTHY UPSTREAM", true],
  [503, "proxy: upstream connect error or disconnect", true],
  [503, "service unavailable", false],
  [503, "x".repeat(512) + "no healthy upstream", false],
  [502, "no healthy upstream", false],
] as const)("query error %s %s", async (status, body, hint) => {
  const fetch = jest.fn().mockResolvedValue({ status, text: async () => body });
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
    baseUrl: "https://engine.test",
    credentials,
    body: {} as any,
    retryConfig: { maxRetries: 0 },
  });
  await expect(query).rejects.toMatchObject({
    httpStatus: status,
    message: hint
      ? "This query engine is scaling up from zero. Please retry in a moment."
      : body,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("returns one message across server versions", () => {
  const message = "Older server wording";
  expect(onlineQueryMessage(message)).toBe(message);
  expect(onlineQueryMessage(JSON.stringify({ detail: message, message }))).toBe(
    message
  );
  expect(onlineQueryMessage(JSON.stringify({ status: 503, message }))).toBe(
    message
  );
  expect(onlineQueryMessage(message + " no healthy upstream")).toBe(
    "This query engine is scaling up from zero. Please retry in a moment."
  );
});
