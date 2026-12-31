import type { RpcTransport } from "@zmkfirmware/zmk-studio-ts-client/transport/index";
import { connectSerial } from "@cormoran/zmk-studio-react-hook";
import { connect as connectWebUsb } from "./webUsb";

export function shouldUseWebUsbForUsbConnection(
  userAgent = navigator.userAgent,
) {
  return /\bAndroid\b/i.test(userAgent) && /\bChrome\//i.test(userAgent);
}

function usbTransport() {
  const api = navigator as Navigator & {
    usb?: { requestDevice?: unknown };
    serial?: { requestPort?: unknown };
  };
  const webUsb = typeof api.usb?.requestDevice === "function";
  const serial = typeof api.serial?.requestPort === "function";
  if (webUsb && (!serial || shouldUseWebUsbForUsbConnection())) return "WebUSB";
  return serial ? "Web Serial" : null;
}

export function isUsbConnectionAvailable() {
  return usbTransport() !== null;
}

export async function connect(): Promise<RpcTransport> {
  const transport = usbTransport();
  if (transport === "WebUSB") return connectWebUsb();
  if (transport === "Web Serial") return connectSerial();
  throw new Error("WebUSB and Web Serial are not supported in this browser.");
}
