import type { RpcTransport } from "@zmkfirmware/zmk-studio-ts-client/transport/index";

type WebUsbDeviceFilterLike = {
  classCode?: number;
  subclassCode?: number;
  protocolCode?: number;
  vendorId?: number;
  productId?: number;
};

type WebUsbEndpointLike = {
  endpointNumber: number;
  direction: "in" | "out";
  packetSize: number;
  type: "bulk" | "interrupt" | "isochronous";
};

type WebUsbAlternateInterfaceLike = {
  alternateSetting: number;
  interfaceName?: string | null;
  interfaceClass: number;
  interfaceSubclass: number;
  endpoints: WebUsbEndpointLike[];
};

type WebUsbInterfaceLike = {
  interfaceNumber: number;
  alternates: WebUsbAlternateInterfaceLike[];
};

type WebUsbConfigurationLike = {
  configurationValue: number;
  interfaces: WebUsbInterfaceLike[];
};

type WebUsbTransferResultLike = {
  data?: DataView;
  status: "ok" | "stall" | "babble";
};

type WebUsbDeviceLike = {
  configuration: WebUsbConfigurationLike | null;
  configurations: WebUsbConfigurationLike[];
  opened: boolean;
  productId?: number;
  productName?: string;
  vendorId?: number;
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface: (interfaceNumber: number) => Promise<void>;
  selectAlternateInterface?: (
    interfaceNumber: number,
    alternateSetting: number,
  ) => Promise<void>;
  controlTransferOut: (
    setup: {
      requestType: "class";
      recipient: "interface";
      request: number;
      value: number;
      index: number;
    },
    data?: Uint8Array,
  ) => Promise<{ status: "ok" | "stall" }>;
  transferIn: (
    endpointNumber: number,
    length: number,
  ) => Promise<WebUsbTransferResultLike>;
  transferOut: (
    endpointNumber: number,
    data: Uint8Array,
  ) => Promise<{ status: "ok" | "stall"; bytesWritten?: number }>;
  clearHalt?: (
    direction: "in" | "out",
    endpointNumber: number,
  ) => Promise<void>;
};

type WebUsbCdcEndpoints = {
  interfaceNumber: number;
  alternateSetting: number;
  controlInterface?: number;
  inEndpoint: WebUsbEndpointLike;
  outEndpoint: WebUsbEndpointLike;
};

type NavigatorWithWebUsb = Navigator & {
  usb?: {
    requestDevice: (options: {
      filters: WebUsbDeviceFilterLike[];
    }) => Promise<WebUsbDeviceLike>;
  };
};

const webUsbCdcFilters: WebUsbDeviceFilterLike[] = [
  { classCode: 0x02 },
  { classCode: 0x0a },
];

const closing = new WeakMap<WebUsbDeviceLike, Promise<void>>();

// Mirror the Web Serial port's 12500 baud, 8N1 and assert DTR/RTS.
// Some devices only implement a subset of ACM. Keep bulk I/O usable.
async function startCdc(
  device: WebUsbDeviceLike,
  index: number,
  claimed: number[],
) {
  if (!claimed.includes(index)) {
    try {
      await device.claimInterface(index);
      claimed.unshift(index);
    } catch {
      // Some devices allow only the data interface to be claimed.
      return false;
    }
  }
  const coding = new Uint8Array(7);
  new DataView(coding.buffer).setUint32(0, 12500, true);
  coding[6] = 8;
  const setup = {
    requestType: "class",
    recipient: "interface",
    index,
  } as const;
  await device
    .controlTransferOut({ ...setup, request: 0x20, value: 0 }, coding)
    .catch(() => undefined);
  const signals = await device
    .controlTransferOut({ ...setup, request: 0x22, value: 3 })
    .catch(() => undefined);
  return signals?.status === "ok";
}

export async function connect(): Promise<RpcTransport> {
  const usb = (navigator as NavigatorWithWebUsb).usb;
  if (!usb) throw new Error("WebUSB is not available in this browser");

  let stage = "requestDevice";
  let selected: WebUsbDeviceLike | undefined;
  const claimed: number[] = [];
  let activeControl: number | undefined;
  try {
    const device = await usb.requestDevice({ filters: webUsbCdcFilters });
    await closing.get(device);
    selected = device;
    stage = "open";
    await device.open();
    stage = "selectConfiguration";
    if (!device.configuration) {
      const configurationValue = device.configurations[0]?.configurationValue;
      if (configurationValue === undefined) {
        throw new Error("No USB configuration is available on this device.");
      }
      await device.selectConfiguration(configurationValue);
    }

    stage = "find CDC endpoints";
    const endpoints = findWebUsbCdcEndpoints(device.configuration);
    if (!endpoints) {
      throw new Error(
        "No CDC bulk data interface was found on the selected WebUSB device.",
      );
    }

    const control = endpoints.controlInterface;
    stage = `claimInterface(${endpoints.interfaceNumber})`;
    try {
      await device.claimInterface(endpoints.interfaceNumber);
    } catch (error) {
      // Android can bind cdc_acm to both interfaces. Chromium recognizes
      // the ACM control descriptor for driver handoff, not the bulk pair.
      if (
        control === undefined ||
        !(error instanceof DOMException) ||
        error.name !== "NetworkError"
      )
        throw error;
      stage = `claimInterface(${control}) CDC ACM control after data ${endpoints.interfaceNumber} failed`;
      await device.claimInterface(control);
      claimed.push(control);
      stage = `claimInterface(${endpoints.interfaceNumber}) data retry after CDC ACM control ${control}`;
      await device.claimInterface(endpoints.interfaceNumber);
    }
    claimed.push(endpoints.interfaceNumber);

    if (endpoints.alternateSetting !== 0) {
      stage = "selectAlternateInterface";
      await device.selectAlternateInterface?.(
        endpoints.interfaceNumber,
        endpoints.alternateSetting,
      );
    }

    if (control !== undefined && (await startCdc(device, control, claimed))) {
      activeControl = control;
    }
    stage = "create streams";
    const abortController = new AbortController();
    const close = createWebUsbCloseHandler(device, claimed, activeControl);
    abortController.signal.addEventListener("abort", () => void close(), {
      once: true,
    });

    return {
      label: createWebUsbLabel(device),
      abortController,
      readable: createWebUsbReadableStream(
        device,
        endpoints.inEndpoint,
        abortController,
      ),
      writable: createWebUsbWritableStream(
        device,
        endpoints.outEndpoint,
        abortController,
      ),
    };
  } catch (caught) {
    if (selected?.opened)
      await closeWebUsbDevice(selected, claimed, activeControl).catch(
        (closeError) => {
          console.warn(
            "Failed to close ZMK WebUSB device after error.",
            closeError,
          );
        },
      );
    const reason =
      caught instanceof Error || caught instanceof DOMException
        ? `${caught.name}: ${caught.message}`
        : String(caught);
    throw new Error(`WebUSB ${stage}: ${reason}`, { cause: caught });
  }
}

function findWebUsbCdcEndpoints(configuration: WebUsbConfigurationLike | null) {
  const candidates: (WebUsbCdcEndpoints & {
    studio: boolean;
    consolePort: boolean;
  })[] = [];
  let fallback: WebUsbCdcEndpoints | undefined;

  for (const usbInterface of configuration?.interfaces ?? []) {
    for (const alternate of usbInterface.alternates) {
      const inEndpoint = alternate.endpoints.find(
        (endpoint) => endpoint.type === "bulk" && endpoint.direction === "in",
      );
      const outEndpoint = alternate.endpoints.find(
        (endpoint) => endpoint.type === "bulk" && endpoint.direction === "out",
      );
      if (!inEndpoint || !outEndpoint) continue;

      const candidate = {
        interfaceNumber: usbInterface.interfaceNumber,
        alternateSetting: alternate.alternateSetting,
        inEndpoint,
        outEndpoint,
      };
      fallback ??= candidate;
      if (alternate.interfaceClass === 0x0a) {
        // Only use the adjacent ACM control interface of a CDC data pair.
        const control = configuration?.interfaces.find(
          (entry) =>
            entry.interfaceNumber === usbInterface.interfaceNumber - 1 &&
            entry.alternates.some(
              (alt) =>
                alt.alternateSetting === 0 &&
                alt.interfaceClass === 0x02 &&
                alt.interfaceSubclass === 0x02,
            ),
        );
        const names = [
          alternate.interfaceName,
          control?.alternates.find((alt) => alt.alternateSetting === 0)
            ?.interfaceName,
        ].join(" ");
        candidates.push({
          ...candidate,
          controlInterface: control?.interfaceNumber,
          studio: /studio|\brpc\b/i.test(names),
          consolePort: /console|logging|shell|debug/i.test(names),
        });
        break; // alternate settings of one data interface are not separate ports
      }
    }
  }

  // ZMK USB logging exposes console first and Studio second. Prefer explicit names.
  candidates.sort((a, b) => a.interfaceNumber - b.interfaceNumber);
  const usable = candidates.filter((port) => !port.consolePort);
  const dualAcm =
    usable.length === 2 &&
    usable.every((port) => port.controlInterface !== undefined);
  return (
    candidates.find((port) => port.studio) ??
    (dualAcm ? usable[1] : usable[0]) ??
    candidates[0] ??
    fallback
  );
}

function createWebUsbReadableStream(
  device: WebUsbDeviceLike,
  endpoint: WebUsbEndpointLike,
  abortController: AbortController,
) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      void pumpWebUsbIn(device, endpoint, abortController.signal, controller);
    },
    cancel() {
      abortController.abort();
    },
  });
}

async function pumpWebUsbIn(
  device: WebUsbDeviceLike,
  endpoint: WebUsbEndpointLike,
  signal: AbortSignal,
  controller: ReadableStreamDefaultController<Uint8Array>,
) {
  let waitingForFrame = true;
  while (!signal.aborted) {
    try {
      const result = await device.transferIn(
        endpoint.endpointNumber,
        endpoint.packetSize,
      );
      if (signal.aborted) return;

      if (result.status === "stall") {
        await device.clearHalt?.("in", endpoint.endpointNumber);
        continue;
      }
      if (result.status !== "ok") {
        throw new Error(`WebUSB transferIn failed with ${result.status}.`);
      }
      if (result.data?.byteLength) {
        const bytes = dataViewToUint8Array(result.data);
        // Ignore startup noise only until the first Studio start-of-frame.
        if (waitingForFrame) {
          const start = bytes.indexOf(0xab);
          if (start < 0) continue;
          waitingForFrame = false;
          controller.enqueue(bytes.subarray(start));
        } else controller.enqueue(bytes);
      }
    } catch (caught) {
      if (!signal.aborted) controller.error(caught);
      return;
    }
  }
}

function createWebUsbWritableStream(
  device: WebUsbDeviceLike,
  endpoint: WebUsbEndpointLike,
  abortController: AbortController,
) {
  return new WritableStream<Uint8Array>({
    async write(chunk) {
      if (abortController.signal.aborted) {
        throw new DOMException("WebUSB connection is closed.", "AbortError");
      }
      await writeWebUsbChunks(device, endpoint, chunk);
    },
    abort() {
      abortController.abort();
    },
  });
}

async function writeWebUsbChunks(
  device: WebUsbDeviceLike,
  endpoint: WebUsbEndpointLike,
  chunk: Uint8Array,
) {
  for (
    let offset = 0;
    offset < chunk.byteLength;
    offset += endpoint.packetSize
  ) {
    const slice = chunk.subarray(offset, offset + endpoint.packetSize);
    const result = await device.transferOut(endpoint.endpointNumber, slice);
    if (result.status === "stall") {
      await device.clearHalt?.("out", endpoint.endpointNumber);
      throw new Error("WebUSB transferOut stalled.");
    }
    if (
      result.status === "ok" &&
      result.bytesWritten !== undefined &&
      result.bytesWritten !== slice.length
    ) {
      throw new Error("Incomplete WebUSB write.");
    }
    if (result.status !== "ok") {
      throw new Error(`WebUSB transferOut failed with ${result.status}.`);
    }
  }
}

function createWebUsbCloseHandler(
  device: WebUsbDeviceLike,
  claimed: number[],
  activeControl?: number,
) {
  let closePromise: Promise<void> | null = null;
  return () => {
    closePromise ??= closeWebUsbDevice(device, claimed, activeControl).catch(
      (caught) => {
        console.warn("Failed to close ZMK WebUSB device.", caught);
      },
    );
    closing.set(device, closePromise);
    return closePromise;
  };
}

async function closeWebUsbDevice(
  device: WebUsbDeviceLike,
  claimed: number[],
  activeControl?: number,
) {
  await delay(0);
  if (activeControl !== undefined && device.opened) {
    await device
      .controlTransferOut({
        requestType: "class",
        recipient: "interface",
        request: 0x22,
        value: 0,
        index: activeControl,
      })
      .catch(() => {
        /* unplugged during cleanup */
      });
  }
  // Release data before control. A failed release must not prevent close().
  for (const number of [...claimed].reverse()) {
    if (!device.opened) return;
    try {
      await device.releaseInterface(number);
    } catch (error) {
      if (!isWebUsbDeviceAlreadyClosed(error))
        console.warn("Failed to release WebUSB interface.", error);
    }
  }
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (attempt > 0) await delay(50);
    try {
      if (device.opened) await device.close();
      return;
    } catch (caught) {
      if (attempt === 9 || isWebUsbDeviceAlreadyClosed(caught)) {
        if (!isWebUsbDeviceAlreadyClosed(caught)) throw caught;
        return;
      }
    }
  }
}

function createWebUsbLabel(device: WebUsbDeviceLike) {
  const vendorId = device.vendorId?.toLocaleString() || "";
  const productId = device.productId?.toLocaleString() || "";
  return [device.productName, `${vendorId}:${productId}`]
    .filter(Boolean)
    .join(" ");
}

function isWebUsbDeviceAlreadyClosed(caught: unknown) {
  return (
    caught instanceof DOMException &&
    caught.name === "InvalidStateError" &&
    /not open|already closed/i.test(caught.message)
  );
}

function dataViewToUint8Array(data: DataView) {
  return new Uint8Array(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  );
}

function delay(ms: number) {
  return new Promise<void>((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}
