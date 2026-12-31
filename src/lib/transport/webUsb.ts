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
  transferIn: (
    endpointNumber: number,
    length: number,
  ) => Promise<WebUsbTransferResultLike>;
  transferOut: (
    endpointNumber: number,
    data: Uint8Array,
  ) => Promise<{ status: "ok" | "stall" }>;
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

export async function connect(): Promise<RpcTransport> {
  const usb = (navigator as NavigatorWithWebUsb).usb;
  if (!usb) throw new Error("WebUSB is not available in this browser");

  let stage = "requestDevice";
  let selected: WebUsbDeviceLike | undefined;
  const claimed: number[] = [];
  try {
    const device = await usb.requestDevice({ filters: webUsbCdcFilters });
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

    stage = `claimInterface(${endpoints.interfaceNumber})`;
    try {
      await device.claimInterface(endpoints.interfaceNumber);
    } catch (error) {
      // Android can bind cdc_acm to both interfaces. Chromium recognizes
      // the ACM control descriptor for driver handoff, not the bulk pair.
      const control = endpoints.controlInterface;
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

    stage = "create streams";
    const abortController = new AbortController();
    const close = createWebUsbCloseHandler(device, claimed);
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
      await closeWebUsbDevice(selected, claimed).catch((closeError) => {
        console.warn(
          "Failed to close ZMK WebUSB device after error.",
          closeError,
        );
      });
    const reason =
      caught instanceof Error || caught instanceof DOMException
        ? `${caught.name}: ${caught.message}`
        : String(caught);
    throw new Error(`WebUSB ${stage}: ${reason}`, { cause: caught });
  }
}

function findWebUsbCdcEndpoints(
  configuration: WebUsbConfigurationLike | null,
): WebUsbCdcEndpoints | null {
  const candidates: WebUsbCdcEndpoints[] = [];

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
      candidates.push(candidate);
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
        return { ...candidate, controlInterface: control?.interfaceNumber };
      }
    }
  }

  return candidates[0] ?? null;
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
        controller.enqueue(dataViewToUint8Array(result.data));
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
    if (result.status !== "ok") {
      throw new Error(`WebUSB transferOut failed with ${result.status}.`);
    }
  }
}

function createWebUsbCloseHandler(device: WebUsbDeviceLike, claimed: number[]) {
  let closePromise: Promise<void> | null = null;
  return () => {
    closePromise ??= closeWebUsbDevice(device, claimed).catch((caught) => {
      console.warn("Failed to close ZMK WebUSB device.", caught);
    });
    return closePromise;
  };
}

async function closeWebUsbDevice(device: WebUsbDeviceLike, claimed: number[]) {
  await delay(0);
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
