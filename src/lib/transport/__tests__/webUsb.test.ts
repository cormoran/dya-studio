import { Request } from "@zmkfirmware/zmk-studio-ts-client";
import { get_encoder } from "@zmkfirmware/zmk-studio-ts-client/framing";
import * as env from "../../viteEnv";
import { connect } from "../webUsb";

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  Reflect.deleteProperty(navigator, "usb");
});

test("retains picker failures even when the hook would swallow NotFoundError", async () => {
  Object.assign(navigator, {
    usb: {
      requestDevice: jest
        .fn()
        .mockRejectedValue(
          new DOMException("No device selected", "NotFoundError"),
        ),
    },
  });
  await expect(connect()).rejects.toThrow(
    "WebUSB requestDevice: NotFoundError: No device selected",
  );
});

test("distinguishes failure after selection from a cancelled picker", async () => {
  const device = {
    open: jest
      .fn()
      .mockRejectedValue(new DOMException("Device gone", "NotFoundError")),
  };
  Object.assign(navigator, {
    usb: { requestDevice: jest.fn().mockResolvedValue(device) },
  });
  await expect(connect()).rejects.toThrow(
    "WebUSB open: NotFoundError: Device gone",
  );
});

test("reports interface and native cause and closes the device without including identifiers", async () => {
  const device = {
    opened: true,
    open: jest.fn(),
    close: jest.fn(),
    serialNumber: "private",
    configuration: {
      interfaces: [
        {
          interfaceNumber: 3,
          alternates: [
            {
              interfaceClass: 10,
              endpoints: [
                { type: "bulk", direction: "in" },
                { type: "bulk", direction: "out" },
              ],
            },
          ],
        },
      ],
    },
    claimInterface: jest
      .fn()
      .mockRejectedValue(new DOMException("Access denied", "NetworkError")),
  };
  Object.assign(navigator, {
    usb: { requestDevice: jest.fn().mockResolvedValue(device) },
  });
  await expect(connect()).rejects.toMatchObject({
    message: "WebUSB claimInterface(3): NetworkError: Access denied",
  });
  expect(device.close).toHaveBeenCalledTimes(1);
});

function mockCdcPair(controlClass = 2) {
  const device = {
    opened: true,
    open: jest.fn(),
    close: jest.fn(),
    configuration: {
      interfaces: [
        {
          interfaceNumber: 0,
          alternates: [
            {
              alternateSetting: 0,
              interfaceClass: controlClass,
              interfaceSubclass: 2,
              endpoints: [],
            },
          ],
        },
        {
          interfaceNumber: 1,
          alternates: [
            {
              alternateSetting: 0,
              interfaceClass: 10,
              endpoints: [
                {
                  type: "bulk",
                  direction: "in",
                  endpointNumber: 2,
                  packetSize: 64,
                },
                {
                  type: "bulk",
                  direction: "out",
                  endpointNumber: 3,
                  packetSize: 64,
                },
              ],
            },
          ],
        },
      ],
    },
    claimInterface: jest.fn().mockResolvedValue(undefined),
    releaseInterface: jest.fn().mockResolvedValue(undefined),
    controlTransferOut: jest.fn().mockResolvedValue({ status: "ok" }),
    transferIn: jest.fn().mockImplementation(() => new Promise(() => {})),
    transferOut: jest.fn().mockResolvedValue({ status: "ok" }),
  };
  Object.assign(navigator, {
    usb: { requestDevice: jest.fn().mockResolvedValue(device) },
  });
  return device;
}

const busy = new DOMException("Unable to claim interface.", "NetworkError");

test("retries the same WebUSB data interface after claiming ACM control and releases both on disconnect", async () => {
  const device = mockCdcPair();
  device.claimInterface.mockRejectedValueOnce(busy);
  const transport = await connect();
  expect(device.claimInterface.mock.calls).toEqual([[1], [0], [1]]);
  expect(device.transferIn).toHaveBeenCalledWith(2, 64);
  await transport.writable.getWriter().write(Uint8Array.of(1));
  expect(device.transferOut).toHaveBeenCalledWith(3, Uint8Array.of(1));
  transport.abortController.abort();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(device.releaseInterface.mock.calls).toEqual([[1], [0]]);
  expect(device.close).toHaveBeenCalledTimes(1);
});

test("initializes ACM even if the first data claim succeeds", async () => {
  const device = mockCdcPair();
  const transport = await connect();
  expect(device.claimInterface.mock.calls).toEqual([[1], [0]]);
  expect(device.controlTransferOut.mock.calls).toEqual([
    [
      {
        requestType: "class",
        recipient: "interface",
        request: 0x20,
        value: 0,
        index: 0,
      },
      Uint8Array.of(0xd4, 0x30, 0, 0, 0, 0, 8),
    ],
    [
      {
        requestType: "class",
        recipient: "interface",
        request: 0x22,
        value: 3,
        index: 0,
      },
      undefined,
    ],
  ]);
  expect(device.controlTransferOut.mock.invocationCallOrder[1]).toBeLessThan(
    device.transferIn.mock.invocationCallOrder[0],
  );
  transport.abortController.abort();
});

test("does not claim an adjacent HID interface", async () => {
  const device = mockCdcPair(3);
  device.claimInterface.mockRejectedValueOnce(busy);
  await expect(connect()).rejects.toThrow("claimInterface(1): NetworkError");
  expect(device.claimInterface.mock.calls).toEqual([[1]]);
});

test("does not retry permission failures", async () => {
  const device = mockCdcPair();
  device.claimInterface.mockRejectedValueOnce(
    new DOMException("Blocked", "SecurityError"),
  );
  await expect(connect()).rejects.toThrow("claimInterface(1): SecurityError");
  expect(device.claimInterface.mock.calls).toEqual([[1]]);
});

test("reports control failure and closes without claiming data again", async () => {
  const device = mockCdcPair();
  device.claimInterface.mockRejectedValue(busy);
  await expect(connect()).rejects.toThrow(
    "claimInterface(0) CDC ACM control after data 1 failed: NetworkError",
  );
  expect(device.claimInterface.mock.calls).toEqual([[1], [0]]);
  expect(device.releaseInterface).not.toHaveBeenCalled();
  expect(device.close).toHaveBeenCalledTimes(1);
});

test("gives up after one retry and releases control when data is still busy", async () => {
  const device = mockCdcPair();
  device.claimInterface
    .mockRejectedValueOnce(busy)
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(busy);
  await expect(connect()).rejects.toThrow(
    "claimInterface(1) data retry after CDC ACM control 0: NetworkError",
  );
  expect(device.claimInterface.mock.calls).toEqual([[1], [0], [1]]);
  expect(device.releaseInterface.mock.calls).toEqual([[0]]);
  expect(device.close).toHaveBeenCalledTimes(1);
});

test("drops only the startup prefix and reports counts without the payload", async () => {
  const device = mockCdcPair();
  for (const bytes of [
    [1, 2],
    [3, 0xab, 4],
    [5, 0xad],
  ]) {
    device.transferIn.mockResolvedValueOnce({
      status: "ok",
      data: new DataView(Uint8Array.from(bytes).buffer),
    });
  }
  const transport = await connect();
  const reader = transport.readable.getReader();
  expect((await reader.read()).value).toEqual(Uint8Array.of(0xab, 4));
  expect((await reader.read()).value).toEqual(Uint8Array.of(5, 0xad));
  expect(transport.usbDiagnostics()).toContain("IN ep2=7B, skipped=3B");
  transport.abortController.abort();
});

test("finishes lowering DTR and closing before reopening the same device", async () => {
  const device = mockCdcPair();
  const first = await connect();
  first.abortController.abort();
  const second = await connect();
  expect(device.controlTransferOut.mock.calls[2][0]).toMatchObject({
    request: 0x22,
    value: 0,
    index: 0,
  });
  expect(device.close.mock.invocationCallOrder[0]).toBeLessThan(
    device.open.mock.invocationCallOrder[1],
  );
  second.abortController.abort();
});

test("keeps bulk transfers usable if control setup is unsupported", async () => {
  const device = mockCdcPair();
  device.controlTransferOut.mockResolvedValue({ status: "stall" });
  const transport = await connect();
  await transport.writable.getWriter().write(Uint8Array.of(1, 2));
  expect(transport.usbDiagnostics()).toContain(
    "lineCoding=stall, DTR/RTS=stall",
  );
  expect(transport.usbDiagnostics()).toContain("OUT ep3=2B");
  transport.abortController.abort();
});

test("records a failed USB read even if RPC hides the exception", async () => {
  const device = mockCdcPair();
  device.transferIn.mockRejectedValueOnce(
    new DOMException("Read failed", "NetworkError"),
  );
  const transport = await connect();
  await expect(transport.readable.getReader().read()).rejects.toThrow(
    "Read failed",
  );
  expect(transport.usbDiagnostics()).toContain("transferIn: NetworkError");
  transport.abortController.abort();
});

async function writeDiscovery(writable: WritableStream<Uint8Array>) {
  const bytes = Request.encode(
    Request.create({ requestId: 0, core: { getDeviceInfo: true } }),
  ).finish();
  await new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Uint8Array.from(bytes));
      controller.close();
    },
  })
    .pipeThrough(new TransformStream(get_encoder()))
    .pipeTo(writable, { preventClose: true });
}

test("sends the real Studio discovery in one transfer and retries once after only 46 non-frame bytes", async () => {
  jest.useFakeTimers();
  const device = mockCdcPair();
  device.transferIn.mockResolvedValueOnce({
    status: "ok",
    data: new DataView(new Uint8Array(46).fill(65).buffer),
  });
  const transport = await connect();
  await writeDiscovery(transport.writable);
  expect(device.transferOut.mock.calls).toEqual([
    [3, Uint8Array.of(0xab, 26, 2, 8, 1, 0xad)],
  ]);
  await jest.advanceTimersByTimeAsync(3000);
  expect(device.transferOut).toHaveBeenCalledTimes(2);
  expect(transport.usbDiagnostics()).toContain("skipped=46B");
  expect(transport.usbDiagnostics()).toContain("discoveryRetry=true");
  expect(transport.usbDiagnostics()).not.toContain("Skipped RX");
  transport.abortController.abort();
  await jest.runAllTimersAsync();
});

test("development diagnostics cap skipped hex across packets and exclude framed data", async () => {
  jest.replaceProperty(env, "RPC_LOG_ENABLED", true);
  const device = mockCdcPair();
  for (const bytes of [
    Uint8Array.of(0, 1, 15),
    new Uint8Array(130).fill(32),
    Uint8Array.of(0xab, 0xde, 0xad),
  ]) {
    device.transferIn.mockResolvedValueOnce({
      status: "ok",
      data: new DataView(bytes.buffer),
    });
  }
  const transport = await connect();
  await transport.readable.getReader().read();
  expect(transport.usbDiagnostics()).toContain(
    "Skipped RX (hex, 128/133B): 00 01 0f 20",
  );
  expect(transport.usbDiagnostics()).not.toContain("ab de ad");
  transport.abortController.abort();
});

test.each(["frame", "abort", "next write", "silence"])(
  "does not replay discovery after %s",
  async (reason) => {
    jest.useFakeTimers();
    const device = mockCdcPair();
    if (reason !== "silence")
      device.transferIn.mockResolvedValueOnce({
        status: "ok",
        data: new DataView(
          Uint8Array.from(reason === "frame" ? [1, 2, 0xab] : [1, 2]).buffer,
        ),
      });
    const transport = await connect();
    await writeDiscovery(transport.writable);
    if (reason === "abort") transport.abortController.abort();
    if (reason === "next write")
      await transport.writable.getWriter().write(Uint8Array.of(5));
    await jest.advanceTimersByTimeAsync(2000);
    expect(device.transferOut).toHaveBeenCalledTimes(
      reason === "next write" ? 2 : 1,
    );
    expect(transport.usbDiagnostics()).toContain("discoveryRetry=false");
    transport.abortController.abort();
    await jest.runAllTimersAsync();
  },
);

test("passes a different request through without replay or changing bytes", async () => {
  jest.useFakeTimers();
  const device = mockCdcPair();
  device.transferIn.mockResolvedValueOnce({
    status: "ok",
    data: new DataView(Uint8Array.of(1).buffer),
  });
  const transport = await connect();
  const writer = transport.writable.getWriter();
  await writer.write(Uint8Array.of(0xab));
  await writer.write(Uint8Array.of(8, 1, 0xad));
  await jest.advanceTimersByTimeAsync(2000);
  expect(
    device.transferOut.mock.calls.map(([, bytes]) => Array.from(bytes)),
  ).toEqual([[0xab], [8, 1, 0xad]]);
  transport.abortController.abort();
  await jest.runAllTimersAsync();
});

function mockDualCdc(firstName = "", secondName = "") {
  const device = mockCdcPair();
  const [control, data] = device.configuration.interfaces;
  Object.assign(control.alternates[0], { interfaceName: firstName });
  device.configuration.interfaces.push(
    {
      ...control,
      interfaceNumber: 2,
      alternates: control.alternates.map((alt) => ({
        ...alt,
        interfaceName: secondName,
      })),
    },
    {
      ...data,
      interfaceNumber: 3,
      alternates: data.alternates.map((alt) => ({
        ...alt,
        endpoints: alt.endpoints.map((ep) => ({
          ...ep,
          endpointNumber: ep.endpointNumber + 2,
        })),
      })),
    },
  );
  return device;
}

test("targets the second ACM pair on a dual console and Studio keyboard", async () => {
  const device = mockDualCdc();
  device.claimInterface.mockRejectedValueOnce(busy);
  const transport = await connect();
  expect(device.claimInterface.mock.calls).toEqual([[3], [2], [3]]);
  expect(device.transferIn).toHaveBeenCalledWith(4, 64);
  await writeDiscovery(transport.writable);
  expect(device.transferOut).toHaveBeenCalledWith(5, expect.any(Uint8Array));
  expect(transport.usbDiagnostics()).toContain("CDC data interfaces=[1,3]");
  transport.abortController.abort();
});

test.each([
  ["ZMK Studio", ""],
  ["", "Zephyr Console"],
])("prefers the first port for named layouts %s / %s", async (a, b) => {
  const device = mockDualCdc(a, b);
  const transport = await connect();
  expect(device.claimInterface.mock.calls).toEqual([[1], [0]]);
  transport.abortController.abort();
});

test("recognizes a fragmented Zephyr banner on a single CDC and avoids sending discovery again", async () => {
  jest.useFakeTimers();
  const device = mockCdcPair();
  for (const chunk of [
    "*** Boot",
    "ing Zephyr OS build 123456789abc ***\r\n",
  ]) {
    device.transferIn.mockResolvedValueOnce({
      status: "ok",
      data: new DataView(
        Uint8Array.from(chunk, (ch) => ch.charCodeAt(0)).buffer,
      ),
    });
  }
  const transport = await connect();
  await writeDiscovery(transport.writable);
  await jest.advanceTimersByTimeAsync(1500);
  expect(device.transferOut).toHaveBeenCalledTimes(1);
  expect(transport.usbDiagnostics()).toContain("CDC data interfaces=[1]");
  expect(transport.usbDiagnostics()).toContain(
    "Zephyr boot log without Studio frame",
  );
  expect(transport.usbDiagnostics()).toContain("skipped=46B");
  expect(transport.usbDiagnostics()).not.toContain("123456789abc");
  transport.abortController.abort();
  await jest.runAllTimersAsync();
});
