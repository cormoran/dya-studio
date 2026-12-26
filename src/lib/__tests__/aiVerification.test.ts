import { act, renderHook, waitFor } from "@testing-library/react";
import { useAiVerification } from "../../hooks/useAiVerification";

jest.mock("../viteEnv", () => ({ AI_SITE_KEY: "test" }));

test("only verify pending sends, reusing a live session and expiring silently", async () => {
  const original = globalThis.fetch;
  const session = jest
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ ttl: 1800 }) });
  globalThis.fetch = session;
  jest.useFakeTimers();
  try {
    const { result, rerender, unmount } = renderHook(
      (pending: boolean) => useAiVerification(pending),
      { initialProps: false },
    );
    expect(result.current.checking).toBe(false);
    expect(session).not.toHaveBeenCalled();
    rerender(true);
    await waitFor(() => expect(result.current.ready).toBe(true));
    rerender(false);
    rerender(true);
    expect(result.current.ready).toBe(true);
    rerender(false);
    act(() => jest.advanceTimersByTime(1800000));
    expect(session).toHaveBeenCalledTimes(1);
    rerender(true);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(session).toHaveBeenCalledTimes(2);
    unmount();
  } finally {
    globalThis.fetch = original;
    jest.useRealTimers();
  }
});
