import {
  Notification,
  Request,
  Response,
} from "../../proto/zmk/input_stream/input_stream";

export const INPUT_STREAM_IDENTIFIER = "zmk__input_stream";

export class InputStreamHandler {
  private enabled = false;
  private position = 0;

  process(request: Request): Response {
    if (request.enableStream !== undefined) {
      this.enabled = true;
      return { ok: {} };
    }

    if (request.disableStream !== undefined) {
      this.enabled = false;
      return { ok: {} };
    }

    return { error: { message: "Unknown input stream request" } };
  }

  private timer?: ReturnType<typeof setInterval>;
  private release?: ReturnType<typeof setTimeout>;
  private callback?: (payload: Uint8Array) => void;

  keyEvent(position: number, pressed: boolean) {
    if (!this.enabled) return;
    this.callback?.(
      Notification.encode({
        keyEvent: { position, pressed, behaviorId: 0, param1: 0, param2: 0 },
      }).finish(),
    );
  }

  notify(callback: (payload: Uint8Array) => void, automatic = true) {
    this.callback = callback;
    // Magnetic keyboards derive their key events from sensor travel.
    if (!automatic) return;
    this.timer = setInterval(() => {
      if (!this.enabled) return;
      const position = this.position;
      this.position = (position + 1) % 24;
      this.keyEvent(position, true);
      this.release = setTimeout(() => this.keyEvent(position, false), 220);
    }, 700);
  }
  disconnect() {
    clearInterval(this.timer);
    clearTimeout(this.release);
    this.callback = undefined;
  }
}
