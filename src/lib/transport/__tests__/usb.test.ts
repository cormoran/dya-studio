import { connectSerial } from "@cormoran/zmk-studio-react-hook";
import { connect as connectWebUsb } from "../webUsb";
import {
  connect,
  isUsbConnectionAvailable,
  shouldUseWebUsbForUsbConnection,
} from "../usb";

jest.mock("@cormoran/zmk-studio-react-hook", () => ({
  connectSerial: jest.fn(),
  isWebSerialSupported: jest.fn(() => "serial" in navigator),
}));

jest.mock("../webUsb", () => ({
  connect: jest.fn(),
}));

type NavigatorWithOptionalTransport = Navigator & {
  serial?: unknown;
  usb?: unknown;
};

const androidChromeUserAgent =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const desktopChromeUserAgent =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

describe("USB transport selection", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete (navigator as NavigatorWithOptionalTransport).serial;
    delete (navigator as NavigatorWithOptionalTransport).usb;
  });

  test("explicit serial retry bypasses WebUSB and retains the browser failure", async () => {
    const spy = jest
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue(androidChromeUserAgent);
    try {
      Object.assign(navigator, {
        usb: { requestDevice: jest.fn() },
        serial: { requestPort: jest.fn() },
      });
      jest.mocked(connectSerial).mockRejectedValueOnce(
        new Error("Failed to open the serial port.", {
          cause: new DOMException("Busy", "NetworkError"),
        }),
      );
      await expect(connect("Web Serial")).rejects.toThrow(
        "Web Serial: NetworkError: Busy",
      );
      expect(connectWebUsb).not.toHaveBeenCalled();
      await connect();
      expect(connectWebUsb).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  test("uses WebUSB for Android Chrome", async () => {
    Object.assign(navigator, {
      usb: { requestDevice: jest.fn() },
      serial: { requestPort: jest.fn() },
    });
    await connectWithUserAgent(androidChromeUserAgent);

    expect(connectWebUsb).toHaveBeenCalledTimes(1);
    expect(connectSerial).not.toHaveBeenCalled();
  });

  test("uses Web Serial for non-Android Chrome", async () => {
    Object.assign(navigator, {
      usb: { requestDevice: jest.fn() },
      serial: { requestPort: jest.fn() },
    });
    await connectWithUserAgent(desktopChromeUserAgent);

    expect(connectSerial).toHaveBeenCalledTimes(1);
    expect(connectWebUsb).not.toHaveBeenCalled();
  });

  test("falls back to WebUSB when Chrome reports a desktop UA without Web Serial", async () => {
    Object.assign(navigator, { usb: { requestDevice: jest.fn() } });
    expect(isUsbConnectionAvailable()).toBe(true);
    await connectWithUserAgent(desktopChromeUserAgent);
    expect(connectWebUsb).toHaveBeenCalledTimes(1);
  });

  test("uses Web Serial on Android when WebUSB is unavailable", async () => {
    Object.assign(navigator, {
      serial: { requestPort: jest.fn() },
      usb: undefined,
    });
    await connectWithUserAgent(androidChromeUserAgent);
    expect(connectSerial).toHaveBeenCalledTimes(1);
  });

  test("detects Android Chrome user agents", () => {
    expect(shouldUseWebUsbForUsbConnection(androidChromeUserAgent)).toBe(true);
    expect(shouldUseWebUsbForUsbConnection(desktopChromeUserAgent)).toBe(false);
  });

  test("treats Web Serial support as USB-capable", () => {
    Object.defineProperty(navigator, "serial", {
      configurable: true,
      value: { requestPort: jest.fn(), getPorts: jest.fn() },
    });

    expect(isUsbConnectionAvailable()).toBe(true);
  });

  test("treats Android Chrome WebUSB as USB-capable without Web Serial", () => {
    const userAgentSpy = jest
      .spyOn(navigator, "userAgent", "get")
      .mockReturnValue(androidChromeUserAgent);
    Object.defineProperty(navigator, "usb", {
      configurable: true,
      value: { requestDevice: jest.fn() },
    });

    expect(isUsbConnectionAvailable()).toBe(true);

    userAgentSpy.mockRestore();
  });
});

async function connectWithUserAgent(userAgent: string) {
  const userAgentSpy = jest
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue(userAgent);

  try {
    await connect();
  } finally {
    userAgentSpy.mockRestore();
  }
}
