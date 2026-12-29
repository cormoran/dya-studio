// A device snapshot belongs to the ZMK dialect of a custom KeyboardHub module.
// Never replay stored RPC packets or treat source-local IDs as destination IDs.
import { z } from "zod";
import type {
  Request as KeyRequest,
  Response as KeyResponse,
} from "@zmkfirmware/zmk-studio-ts-client/keymap";
import { loadFastKeymap, type FastKeymapCall } from "../fastKeymap";
import { crc32Update } from "../fastKeymap/fingerprint";
import { stableStringify } from "../versionHistory/diff";
import type { KeymapDocument } from "./abyssExportPayload";
import { translateDya2Binding, type Dya2Binding } from "./dya2Bindings";
import {
  captureDya2Runtime,
  prepareDya2Runtime,
  validateDya2Runtime,
} from "./dya2Runtime";
import {
  readDya2Modules,
  validateDya2Modules,
  checkDya2Modules,
  writeDya2Modules,
  verifyDya2Modules,
} from "./dya2Modules";

const moduleName = "DYA2 ZMK migration";
const uint = z.number().int().min(0).max(0xffffffff);
const format = z.object({
  version: z.literal(1),
  layout: z.enum(["DYA2 ANSI", "JIS", "DYA2 ANSI (touch:F)", "JIS (touch:F)"]),
  behaviors: z
    .array(
      z.object({
        localId: uint,
        alias: z.string().max(128),
        displayName: z.string().max(256),
      }),
    )
    .min(1)
    .max(1024),
  layers: z
    .array(
      z.object({
        id: uint,
        name: z.string().max(128),
        bindings: z
          .array(
            z.object({
              behaviorId: z.number().int().min(-1).max(0x7fffffff),
              param1: uint,
              param2: uint,
            }),
          )
          .length(86),
      }),
    )
    .min(8)
    .max(12),
  runtime: z.unknown(),
  settings: z.unknown(),
});
function parse(value: unknown) {
  const result = format.safeParse(value);
  if (!result.success)
    throw new Error("Invalid DYA2 backup. Check the layout and layer sizes.");
  const data = result.data;
  if (data.layers.some((layer, i) => layer.id !== i))
    throw new Error("DYA2 layer IDs must be in their original order.");
  return {
    ...data,
    runtime: validateDya2Runtime(data.runtime),
    settings: validateDya2Modules(data.settings),
  };
}
export type Backup = ReturnType<typeof parse>;
export interface Device {
  onNotify?: (id: string, listener: (bytes: Uint8Array) => void) => () => void;
  fast: FastKeymapCall;
  key: (request: Partial<KeyRequest>) => Promise<KeyResponse>;
  ids: readonly string[];
  indexOf: (id: string) => number | undefined;
  rpc: (id: string, payload: Uint8Array) => Promise<Uint8Array | undefined>;
}
type BackupModule = {
  name?: string;
  firmwareDialect?: { zmk?: { dya2?: unknown; dya2Checksum?: unknown } };
};
function isBackupModule(entry: unknown): entry is BackupModule {
  const module = entry as BackupModule | undefined;
  const dialect = module?.firmwareDialect?.zmk;
  // A renamed module still contains the private device snapshot.
  return (
    module?.name === moduleName ||
    dialect?.dya2 !== undefined ||
    dialect?.dya2Checksum !== undefined
  );
}

export function withoutBackup(doc: KeymapDocument): KeymapDocument {
  if (!doc.modules?.some(isBackupModule)) return doc;
  return {
    ...doc,
    modules: doc.modules.filter((entry) => !isBackupModule(entry)),
  };
}

// A record can be renamed or re-serialized without changing what it does.
// Detect accidental edits to either half of the pair, not authenticity.
function checksum(doc: KeymapDocument, backup: unknown): number {
  const { layers, combos, macros, modules = [] } = doc;
  // Mirror JSON transport (e.g. drop undefined properties) before sorting keys.
  const content = JSON.parse(
    JSON.stringify({ layers, combos, macros, modules, backup }),
  );
  return crc32Update(0, new TextEncoder().encode(stableStringify(content)));
}

export function embedBackup(
  doc: KeymapDocument,
  backup: Backup,
): KeymapDocument {
  const preview = withoutBackup(doc);
  const dya2Checksum = checksum(preview, backup);
  return {
    ...preview,
    modules: [
      ...(preview.modules ?? []),
      {
        name: moduleName,
        type: "custom",
        values: [],
        firmwareDialect: { zmk: { dya2: backup, dya2Checksum } },
      },
    ],
  };
}

export function extractBackup(doc: KeymapDocument): Backup | undefined {
  const entries = (doc.modules ?? []).filter(isBackupModule);
  if (!entries.length) return;
  if (entries.length !== 1) throw new Error("Multiple DYA2 backups.");
  const { dya2, dya2Checksum } = entries[0].firmwareDialect?.zmk ?? {};
  const backup = parse(dya2);
  if (dya2Checksum !== checksum(withoutBackup(doc), dya2))
    throw new Error(
      "The DYA2 backup and keymap no longer match. Create a new backup before restoring.",
    );
  return backup;
}
async function readMap(device: Device) {
  // Do not reuse a fingerprint cache across source and destination.
  const model = await loadFastKeymap(device.fast, {
    storage: { getItem: () => null, setItem: () => {} } as unknown as Storage,
  });
  const layout = model.layouts[model.activeLayoutIndex]?.name;
  return { model, layout };
}
export async function snapshot(device: Device) {
  const { model, layout } = await readMap(device);
  const runtime = await captureDya2Runtime(device.rpc, device.ids);
  const settings = await readDya2Modules(
    device.rpc,
    device.indexOf,
    device.onNotify,
  );
  return parse({
    version: 1,
    layout,
    behaviors: model.behaviors,
    layers: model.layers,
    runtime,
    settings,
  });
}
const same = (a: Dya2Binding, b: Dya2Binding) =>
  a.behaviorId === b.behaviorId &&
  a.param1 === b.param1 &&
  a.param2 === b.param2;

export async function planRestore(device: Device, source: Backup) {
  if (
    (await device.key({ checkUnsavedChanges: true })).checkUnsavedChanges !==
    false
  )
    throw new Error("Save or discard pending keymap changes first.");
  const { model, layout } = await readMap(device);
  const target = model.behaviors;
  const layoutIndex = model.layouts.findIndex((l) => l.name === source.layout);
  if (
    layoutIndex < 0 ||
    model.layers.length !== 12 ||
    model.layers.some((l, i) => l.id !== i || l.bindings.length !== 86) ||
    !target.some((b) => b.alias === "out_tog")
  )
    throw new Error(
      "Connect DYA2 running DYA OS with the latest default keymap.",
    );
  // ZMK without the split-only LED driver returns UINT16_MAX for the
  // stock animation trio. Recover only the complete, exact factory pattern.
  // Other unavailable behaviors must still fail preflight.
  const missingLED =
    !source.behaviors.some(
      (b) => b.localId === 65535 || b.alias === "animtrig",
    ) &&
    [0, 1, 2].every((i) =>
      same(source.layers[5].bindings[48 + i], {
        behaviorId: 65535,
        param1: 0,
        param2: i,
      }),
    );
  const translate = (
    b: Dya2Binding,
    remap: { macros: Map<number, number>; dances: Map<number, number> },
  ) => translateDya2Binding(b, source.behaviors, target, remap);
  const current = await captureDya2Runtime(device.rpc, device.ids);
  const plan = prepareDya2Runtime(
    source.runtime,
    current,
    translate,
    target,
    layout !== source.layout,
  );
  checkDya2Modules(
    source.settings,
    await readDya2Modules(device.rpc, device.indexOf, device.onNotify),
  );
  function mapKey(
    layer: number,
    pos: number,
    binding: Dya2Binding,
    remap: Pick<typeof plan, "macros" | "dances">,
  ) {
    if (missingLED && layer === 5 && pos >= 48 && pos <= 50) {
      return translateDya2Binding(
        binding,
        [
          {
            localId: 65535,
            alias: "animtrig",
            displayName: "Animation trigger",
          },
        ],
        target,
      );
    }
    return translate(binding, remap);
  }
  const layers = source.layers.map((l, i) => {
    const name = l.name;
    if (name.includes("\0")) throw new Error("Invalid DYA2 layer name.");
    if (
      name !== model.layers[i].name &&
      (model.maxLayerNameLength === 0 ||
        new TextEncoder().encode(name).length > model.maxLayerNameLength)
    )
      throw new Error("Layer name exceeds the DYA OS limit: " + name);
    for (const [pos, b] of l.bindings.entries()) {
      try {
        mapKey(i, pos, b, plan);
      } catch (e) {
        throw new Error(name + " [" + pos + "] " + String(e));
      }
    }
    return l;
  });
  return async () => {
    let staged = false;
    let active = model;
    try {
      if (layout !== source.layout) {
        const r = await device.key({ setActivePhysicalLayout: layoutIndex });
        if (!r.setActivePhysicalLayout?.ok)
          throw new Error("DYA2 layout selection failed.");
        staged = true;
        if (!(await device.key({ saveChanges: true })).saveChanges?.ok)
          throw new Error("DYA2 layout save failed.");
        staged = false;
        active = (await readMap(device)).model;
      }
    } catch (error) {
      if (staged)
        await device.key({ discardChanges: true }).catch(() => undefined);
      throw error;
    }
    const remap = await plan.apply(device.rpc);
    const expected = layers.map((l) => ({
      ...l,
      bindings: l.bindings.map((b, pos) => mapKey(l.id, pos, b, remap)),
    }));
    try {
      for (const l of expected) {
        if (active.layers[l.id].name !== l.name) {
          if (
            (
              await device.key({
                setLayerProps: { layerId: l.id, name: l.name },
              })
            ).setLayerProps !== 0
          )
            throw new Error("Cannot rename layer " + l.id);
          staged = true;
        }
        for (const [keyPosition, binding] of l.bindings.entries()) {
          if (same(active.layers[l.id].bindings[keyPosition], binding))
            continue;
          const r = await device.key({
            setLayerBinding: { layerId: l.id, keyPosition, binding },
          });
          if (r.setLayerBinding !== 0)
            throw new Error(
              "DYA2 rejected " + l.name + " [" + keyPosition + "]",
            );
          staged = true;
        }
      }
      if (staged && !(await device.key({ saveChanges: true })).saveChanges?.ok)
        throw new Error("DYA2 keymap save failed.");
    } catch (error) {
      if (staged)
        await device.key({ discardChanges: true }).catch(() => undefined);
      throw error;
    }
    await writeDya2Modules(
      device.rpc,
      source.settings,
      device.indexOf,
      device.onNotify,
    );
    const actual = await snapshot(device);
    if (
      actual.layout !== source.layout ||
      expected.some(
        (l, i) =>
          l.name !== actual.layers[i]?.name ||
          l.bindings.some((b, p) => !same(b, actual.layers[i].bindings[p])),
      )
    )
      throw new Error("DYA2 keymap readback mismatch.");
    plan.verify(actual.runtime);
    verifyDya2Modules(source.settings, actual.settings);
  };
}
