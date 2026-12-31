import { connect } from "../webUsb";

afterEach(() => {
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

test("drops only bytes before the first Studio frame", async () => {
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
  expect(device.transferOut).toHaveBeenCalledWith(3, Uint8Array.of(1, 2));
  transport.abortController.abort();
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
  await transport.writable.getWriter().write(Uint8Array.of(1));
  expect(device.transferOut).toHaveBeenCalledWith(5, expect.any(Uint8Array));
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
