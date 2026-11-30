// Upload retry helper tests (2026-11-30). Pure logic with injected
// fakes — no network, no DB.

import { describe, it, expect, vi } from "vitest";
import { fetchWithUploadRetry } from "./upload-retry";

function fakeResponse(status: number): Response {
  return { status, ok: status >= 200 && status < 300 } as Response;
}

const noSleep = () => Promise.resolve();

describe("fetchWithUploadRetry", () => {
  it("returns the first successful response without retrying", async () => {
    const fetchImpl = vi.fn(async () => fakeResponse(201));
    const res = await fetchWithUploadRetry("/x", { method: "POST" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: noSleep,
    });
    expect(res.status).toBe(201);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a network throw with the same init (same idempotency key)", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(fakeResponse(201));
    const init: RequestInit = {
      method: "POST",
      headers: { "Idempotency-Key": "key-123" },
      body: new FormData(),
    };
    const res = await fetchWithUploadRetry("/x", init, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: noSleep,
    });
    expect(res.status).toBe(201);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][1]).toBe(init);
    expect(fetchImpl.mock.calls[1][1]).toBe(init);
  });

  it("retries 5xx but never 4xx", async () => {
    const five = vi
      .fn()
      .mockResolvedValueOnce(fakeResponse(503))
      .mockResolvedValueOnce(fakeResponse(201));
    const res = await fetchWithUploadRetry("/x", {}, {
      fetchImpl: five as unknown as typeof fetch,
      sleep: noSleep,
    });
    expect(res.status).toBe(201);
    expect(five).toHaveBeenCalledTimes(2);

    const four = vi.fn(async () => fakeResponse(422));
    const res4 = await fetchWithUploadRetry("/x", {}, {
      fetchImpl: four as unknown as typeof fetch,
      sleep: noSleep,
    });
    expect(res4.status).toBe(422);
    expect(four).toHaveBeenCalledTimes(1);
  });

  it("gives up after the attempt budget and rethrows", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(
      fetchWithUploadRetry("/x", {}, {
        attempts: 3,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: noSleep,
      })
    ).rejects.toThrow("Failed to fetch");
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("returns the final 5xx response when the budget runs out on 5xx", async () => {
    const fetchImpl = vi.fn(async () => fakeResponse(500));
    const res = await fetchWithUploadRetry("/x", {}, {
      attempts: 2,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: noSleep,
    });
    // The final 5xx is returned (not thrown) so callers can show
    // the server's own error message.
    expect(res.status).toBe(500);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("defers the retry until the app is visible again (sleeping phone)", async () => {
    const order: string[] = [];
    let hidden = true;
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(async () => {
        order.push("attempt1");
        throw new TypeError("Failed to fetch");
      })
      .mockImplementationOnce(async () => {
        order.push("attempt2");
        return fakeResponse(201);
      });
    const waitForVisible = vi.fn(async () => {
      order.push("visible");
      hidden = false;
    });
    const res = await fetchWithUploadRetry("/x", {}, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: noSleep,
      isHidden: () => hidden,
      waitForVisible,
    });
    expect(res.status).toBe(201);
    expect(waitForVisible).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["attempt1", "visible", "attempt2"]);
  });

  it("does not wait for visibility when the app is already visible", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(fakeResponse(201));
    const waitForVisible = vi.fn(async () => {});
    const res = await fetchWithUploadRetry("/x", {}, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: noSleep,
      isHidden: () => false,
      waitForVisible,
    });
    expect(res.status).toBe(201);
    expect(waitForVisible).not.toHaveBeenCalled();
  });

  it("backs off between attempts", async () => {
    const delays: number[] = [];
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(
      fetchWithUploadRetry("/x", {}, {
        attempts: 3,
        baseDelayMs: 1000,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        sleep: async (ms) => {
          delays.push(ms);
        },
        isHidden: () => false,
      })
    ).rejects.toThrow("Failed to fetch");
    expect(delays).toEqual([1000, 2000]);
  });
});
