import { act, renderHook } from "@testing-library/react";
import { useVoiceInput } from "../useVoiceInput";

class MockRecognition {
  static last: MockRecognition;
  lang = "";
  start = () => {
    MockRecognition.last = this;
    this.onstart();
  };
  stop = jest.fn();
  abort = jest.fn();
  onstart!: () => void;
  onresult!: (event: unknown) => void;
  onend!: () => void;
  onerror!: (event: { error: string }) => void;
  say(text: string, isFinal = true) {
    act(() =>
      this.onresult({ results: [{ 0: { transcript: text }, isFinal }] }),
    );
  }
}
const browser = window as Window & {
  webkitSpeechRecognition?: typeof MockRecognition;
};
beforeEach(() => {
  jest.useFakeTimers();
  browser.webkitSpeechRecognition = MockRecognition;
});
afterEach(() => {
  delete browser.webkitSpeechRecognition;
  jest.useRealTimers();
});
function setup() {
  const hook = renderHook((open: boolean) => useVoiceInput(open, 1), {
    initialProps: true,
  });
  const submit = jest.fn();
  act(() => hook.result.current.start(submit));
  return { ...hook, submit, mic: MockRecognition.last };
}
function wait(ms: number) {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
}
test("unsupported browsers keep text input only", () => {
  delete browser.webkitSpeechRecognition;
  expect(
    renderHook(() => useVoiceInput(true, 1)).result.current.supported,
  ).toBe(false);
});
test("new results restart the timer and browser end preserves pending final text", () => {
  const { result, submit, mic } = setup();
  mic.say("turn", false);
  wait(1500);
  mic.say("turn on");
  expect(result.current.transcript).toBe("turn on");
  act(() => mic.onend());
  wait(1999);
  expect(submit).not.toHaveBeenCalled();
  wait(1);
  expect(submit).toHaveBeenCalledWith("turn on");
  mic.say("late");
  wait(3000);
  expect(submit).toHaveBeenCalledTimes(1);
});
test("interim text alone cannot change the keyboard", () => {
  const { submit, mic } = setup();
  mic.say("off", false);
  wait(2000);
  expect(mic.stop).toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  mic.say("on");
  expect(submit).toHaveBeenCalledWith("on");
});
test.each(["cancel", "close", "unmount", "error"])(
  "%s prevents delayed submission",
  (action) => {
    const { result, submit, mic, unmount, rerender } = setup();
    mic.say("on");
    if (action === "cancel") act(() => result.current.cancel());
    if (action === "close") rerender(false);
    if (action === "unmount") unmount();
    if (action === "error") {
      act(() => mic.onerror({ error: "not-allowed" }));
      expect(result.current.error).toMatch(/permissions/);
    }
    mic.say("late");
    wait(3000);
    expect(mic.abort).toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  },
);

test("keeps listening and sends only new final segments", () => {
  const { result, submit, mic } = setup();
  mic.say("first");
  wait(2000);
  expect(result.current.listening).toBe(true);
  expect(result.current.transcript).toBe("");
  act(() =>
    mic.onresult({
      results: ["first", "second"].map((transcript) => ({
        0: { transcript },
        isFinal: true,
      })),
    }),
  );
  expect(result.current.transcript).toBe("second");
  wait(2000);
  act(() => mic.onend());
  wait(300);
  MockRecognition.last.say("third");
  wait(2000);
  expect(submit.mock.calls).toEqual([["first"], ["second"], ["third"]]);
});

test("backgrounding stops recognition and drops unsent speech", () => {
  const { mic, result, submit } = setup();
  mic.say("do not send");
  const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(true);
  try {
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(mic.abort).toHaveBeenCalled();
    expect(result.current.listening).toBe(false);
    expect(result.current.transcript).toBe("");
    wait(3000);
    expect(submit).not.toHaveBeenCalled();
  } finally {
    hidden.mockRestore();
  }
});

test.each(["interim", "final", "no-speech", "silence"])(
  "recovers from a missing end event after %s without replaying speech",
  (scenario) => {
    const { mic, submit, result } = setup();
    if (scenario === "no-speech")
      act(() => mic.onerror({ error: "no-speech" }));
    if (scenario === "interim" || scenario === "final") {
      mic.say("draft", false);
      wait(2000);
      if (scenario === "final") mic.say("confirmed");
    }
    wait(scenario === "silence" ? 30000 : 3000);
    expect(mic.abort).toHaveBeenCalledTimes(1);
    wait(300);
    const next = MockRecognition.last;
    expect(next).not.toBe(mic);
    expect(result.current.transcript).toBe("");
    mic.say("stale");
    act(() => mic.onend());
    next.say("new");
    wait(2000);
    expect(submit.mock.calls).toEqual(
      scenario === "final" ? [["confirmed"], ["new"]] : [["new"]],
    );
  },
);

test("cancelling during recovery prevents restart", () => {
  const { mic, result } = setup();
  wait(30000);
  act(() => result.current.cancel());
  wait(31000);
  expect(MockRecognition.last).toBe(mic);
  expect(result.current.listening).toBe(false);
});

test("recovers if a restarted recognizer never reports startup", () => {
  const { mic, submit } = setup();
  act(() => mic.onend());
  class SilentRecognition extends MockRecognition {
    override start = () => {
      MockRecognition.last = this;
    };
  }
  browser.webkitSpeechRecognition = SilentRecognition;
  wait(300);
  const stalled = MockRecognition.last;
  wait(30300);
  expect(stalled.abort).toHaveBeenCalled();
  MockRecognition.last.say("back");
  wait(2000);
  expect(submit.mock.calls).toEqual([["back"]]);
});
