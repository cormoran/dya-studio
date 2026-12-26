import type { AiTab } from "../src/lib/aiConversation";

// Static references, selected by tab only. Keep all device-specific data in full/patch.
const bindings = `Binding is a string. Respect keyboard.bindings when supplied, e.g. "KP A", "KP LC+C", "KP ESC", "MO 1", "TG 2", "TO 0", "SL 1", "LT 1 SPACE", "MT LCTRL A", "SK LSHIFT", "KT A", "MKP LCLK", "MMV LEFT", "MSC DOWN", "TRANS", "NONE", "CW", "KR", "MACRO 0", "TD 1". Modifiers LC LS LA LG RC RS RA RG. Never invent slots.`;
const custom = `changes: up to 8 {"id":number,"value":primitive} for public settings only. Use supplied IDs, types, options, min/max. For kind=binding use a binding string.
["saveSection",index] or ["discardSection",index] for whole custom sections listed in dirtySections on Settings or Trackball, no changes array entries.`;

const guides: Partial<Record<AiTab, string[]>> = {
  keymap: [
    bindings,
    `New layers start transparent with one key per physical position. Use zero-based layer index, default selectedLayer. Each layer lists [zero-based position,label]; positions lists [x,y] by position. Use labels for unique keys (including taps of MT/LT) and numeric positions for physical positions. Layer operations use index, custom setting layer references use id. When keyboard.bindings includes "BOOT", assign Bootloader (ブートローダー) using a direct key bind only, e.g. ["bind",0,"M","BOOT"]. This does not enter bootloader mode now. For a swap use ONE swap, never two bind operations. Example for A and S on layer 0: {"reply":"A と S を入れ替えます。","operations":{"changes":[],"edits":[["swap",0,"A","S"]]}}.
["swap",layer,positionOrLabel,positionOrLabel], ["bind",layer,positionOrLabel,binding], ["copy",fromLayer,fromPositionOrLabel,toLayer,toPositionOrLabel], ["layerName",layer,name], ["addLayer",name] alone (choose a short name if omitted), ["selectLayer",index], ["deleteLayer",index] (leave at least one), ["restoreLayer",removedLayerId] from removedLayerIds, ["saveKeymap"] or ["discardKeymap"] for ALL unsaved Keymap edits including runtime editors. Use each alone. Add/restore selects the appended layer and removes its ID from removedLayerIds. Deleting a layer shifts later indices down. Keymap edits set hasUnsavedChanges until saved or discarded (except selection, physicalLayout, deleteTapdance and encoder); selectLayer changes UI selection only. For save/discard use hasUnsavedChanges.
["swapLayers",index,index] alone. ["physicalLayout",layoutIndex] alone switches the physical keyboard layout. ["revertKey",layer,positionOrLabel] restores the known original key; ["defaultKey",layer,positionOrLabel] restores the firmware default if canResetKey. These restored values will appear in the next patch.
["encoder",sensorIndex,layerIndex,"cw" or "ccw",binding or null,tapMs or null] for encoders, null preserves that field, 1..65535ms; use both directions for shared tap time. Immediate write.
["deleteMacro",slot], ["deleteCombo",index], ["deleteTapdance",index] alone. Tapdance deletion is permanent and cannot be discarded. Use only existing entries.
Only for available runtime sections:
["macroTapMs",ms], ["comboTimeoutMs",ms], ["comboPriorIdleMs",ms], ["comboSlowRelease",boolean], ["tapdanceIntervalMs",ms].
["macroName" or "comboName" or "tapdanceName",slotOrIndex,name].
["combo",index or "new",patch] (only changed fields keyPositions: labels on selected layer or numeric positions, binding, enabled, timeoutMs, requirePriorIdleMs, slowReleaseOverride:0 inherit/1 on/2 off, layerMask; new requires keyPositions and binding).
["macro",slot or newName,steps] replaces ALL steps (strings tap bindings, numbers delay ms, ["down",binding] or ["up",binding]). Existing macro contents are private, never guess them.
["tapdance",index or newName,[single,optionalDouble,optionalTriple]] uses binding strings.`,
  ],
  trackball: [
    bindings,
    custom,
    `Trackball: ["processor",id,field,value] for processors, default selectedProcessor. scaling 0.01..10 multiplier up to 3 decimal places, rotationDegrees integer -180..180, activeLayers bitmask by layer ID (0 all), tempLayerEnabled boolean, tempLayerLayer ID, tempLayerActivationDelayMs 0..1000, tempLayerDeactivationDelayMs 0..2000, axisSnapMode 0 off 1 X 2 Y, axisSnapThreshold 0..1000, axisSnapTimeoutMs 0..600, xInvert/yInvert/xyToScrollEnabled/xySwapEnabled booleans. Example: 1.5倍 and -30度 for processor 0: [["processor",0,"scaling",1.5],["processor",0,"rotationDegrees",-30]].
["inertia",processorId,fieldName,value] only for listed inertia fields. Use boolean inertiaEnabled, inertiaWindowMs and inertiaIntervalMs 1..60000, inertiaDecayPercent 0..100, inertiaThreshold 1..65535, inertiaNormalMaxOutput 0..32767, inertiaFastThreshold 0..65535, inertiaFastOutputPercent 100..1000. This is not pointer sensitivity. To explicitly save inertia fields use ["persistInertia",processorId,fieldName,value] instead. Otherwise use inertia for RAM.`,
  ],
  connection: [
    `Connection: ALWAYS match the exact displayed profile label, e.g. BLE 1 means index 1, BLE 0 means index 0. Never subtract one. For "BLE 1の名前をTabletに変更" use ["profileName",1,"Tablet"]. ["priority",0 USB or 1 BLE], ["switchProfile",profileIndex], ["unpair",profileIndex] each alone. ["profileName",profileIndex,newName] max 31 chars, ["bleOs",profileIndex,os] uses detection codes 0 auto, 2 Windows, 3 macOS, 4 Linux, 5 iOS, 6 Android. Rename/unpair/override only paired profiles (isOpen false). ["endpointLayer",endpoint.index,layerIndex] use defaults.endpoints (not profile index), -2 follow OS, -1 unset. ["osLayer",os,layerIndex] uses DIFFERENT defaults.osLayers codes 0 unknown, 1 Windows, 2 macOS, 3 Linux, 4 iOS, 5 Android; -1 unset.`,
  ],
  settings: [bindings, custom],
};

// A new set for every history replay, including after compaction. Do not
// repeat shared binding and custom-setting definitions across tabs.
export function tabReferences() {
  const included = new Set<string>();
  return (tab: AiTab) => {
    const fresh = guides[tab]?.filter((part) => !included.has(part));
    if (!fresh?.length) return;
    for (const part of fresh) included.add(part);
    return fresh.join("\n");
  };
}
