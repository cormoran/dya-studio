import type { RpcTransport } from "@zmkfirmware/zmk-studio-ts-client/transport/index";
import { connectSerial } from "@cormoran/zmk-studio-react-hook";
import { connect as connectWebUsb } from "./webUsb";

export function shouldUseWebUsbForUsbConnection(
  userAgent = navigator.userAgent,
) {
  return /\bAndroid\b/i.test(userAgent) && /\bChrome\//i.test(userAgent);
}

export function usbSupport() {
  const api = navigator as Navigator & {
    usb?: { requestDevice?: unknown };
    serial?: { requestPort?: unknown };
  };
  const webUsb = typeof api.usb?.requestDevice === "function";
  const serial = typeof api.serial?.requestPort === "function";
  const transport =
    webUsb && (!serial || shouldUseWebUsbForUsbConnection())
      ? "WebUSB"
      : serial
        ? "Web Serial"
        : null;
  return { webUsb, serial, transport } as const;
}

export function isUsbConnectionAvailable() {
  return usbSupport().transport !== null;
}

export async function connect(override?: "Web Serial"): Promise<RpcTransport> {
  if (override === "Web Serial") {
    try {
      return await connectSerial();
    } catch (error) {
      const reason =
        error instanceof Error && error.cause ? error.cause : error;
      throw new Error(`Web Serial: ${String(reason)}`, { cause: error });
    }
  }
  const { transport } = usbSupport();
  if (transport === "WebUSB") return connectWebUsb();
  if (transport === "Web Serial") return connectSerial();
  throw new Error("WebUSB and Web Serial are not supported in this browser.");
}
