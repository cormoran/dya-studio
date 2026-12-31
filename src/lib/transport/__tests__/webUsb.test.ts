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
