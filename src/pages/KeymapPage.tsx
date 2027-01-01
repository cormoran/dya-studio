import { useHallScan } from "../hooks/useHallScan";
import { HallCalibration } from "../components/HallCalibration";
import { HallEditor } from "../components/HallEditor";
import type { AiKeyboard } from "../lib/aiKeyboard";
import {
  MacroItemPreview,
  TapDanceItemPreview,
} from "../components/macroCombo/RuntimeItemPreview";
import { RuntimeBehaviorContext } from "../contexts/RuntimeBehaviorContext";
import { KeymapLayerTabs } from "../components/KeymapLayerTabs";
import { KeymapSharingMenu } from "../components/importExport/KeymapSharingMenu";
import { ResponsiveButton } from "../components/ResponsiveButton";
import {
  createElement,
  useImperativeHandle,
  useState,
  useContext,
  useCallback,
  useMemo,
  useEffect,
  useRef,
  useLayoutEffect,
} from "react";
import {
  IconKeyboard,
  IconChevronLeft,
  IconChevronRight,
  IconArrowsMaximize,
  IconAppWindow,
  IconPlayerTrackNext,
  IconDeviceFloppy,
  IconAlertCircle,
  IconLoader2,
  IconPlus,
  IconChevronDown,
  IconRestore,
  IconAlertTriangle,
  IconInfoCircle,
  IconPencil,
  IconLock,
  IconRefresh,
  IconX,
  IconLink,
  IconCode,
  IconMusic,
  IconSettings,
} from "@tabler/icons-react";
import { useStudioLockState } from "@cormoran/zmk-studio-react-hook";
import * as Dialog from "@radix-ui/react-dialog";
import * as Popover from "@radix-ui/react-popover";
import * as Switch from "@radix-ui/react-switch";
import { ConnectionContext } from "../contexts/DeviceConnectionContext";
import { KeyboardLayoutContext } from "../contexts/KeyboardLayoutContext";
import { KeyboardLayout } from "../components/KeyboardLayout";
import { BrowserKeyInputOverlay } from "../components/BrowserKeyInputOverlay";
import { EditorTooltip } from "../components/EditorTooltip";
import { KeycodeSelector } from "../components/KeycodeSelector";
import {
  RuntimeListCard,
  UnsupportedFeatureCard,
} from "../components/macroCombo/RuntimeListCard";
import {
  RuntimeEditors,
  type RuntimeView,
} from "../components/macroCombo/RuntimeEditors";
import { useRuntimeTapDance } from "../hooks/useRuntimeTapDance";
import {
  SensorRotationConfig,
  type EncoderEditor,
  type EncoderTarget,
} from "../components/SensorRotationConfig";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { useKeymap, getKeymapLoadingLabel } from "../hooks/useKeymap";
import { usePhysicalLayoutModules } from "../hooks/usePhysicalLayoutModules";
import type { ProcessorTarget } from "../contexts/ModulePreviewContext";
import { useRuntimeMacro } from "../hooks/useRuntimeMacro";
import { useMacroEditor } from "../components/macroCombo/useMacroEditor";
import { useRuntimeCombo, type Combo } from "../hooks/useRuntimeCombo";
import { useComboEditor } from "../components/macroCombo/useComboEditor";
import {
  comboToDraft,
  comboEditStatus,
  formatComboBehavior,
  defaultBehaviorBinding,
  formatLayerScope,
} from "../components/macroCombo/comboUtils";
import { StatusDot } from "../components/EditStatusIndicator";
import { useInputStream } from "../hooks/useInputStream";
import { getAvailableLayouts, getLayoutLabel } from "../lib/keyboardLayouts";
import type { BehaviorBinding } from "../hooks/useKeymap";
import { useStudioUnlock } from "../hooks/useStudioUnlock";
import { useLanguage } from "../hooks/useLanguage";
import { formatBehaviorBinding } from "../lib/behaviorMetadata";
import { ResetVersionMenu } from "../components/versionHistory/ResetVersionMenu";
import { VersionDiffModal } from "../components/versionHistory/VersionDiffModal";
import { useKeymapVersionHistory } from "../hooks/versionHistory/useKeymapVersionHistory";
import { useMobileLayout } from "../hooks/useMobileLayout";
import { useIsTabActive } from "../hooks/useIsTabActive";
import type { FloatingWindowPosition } from "../hooks/useFloatingWindow";
import "./keymap.css";

export function KeymapPage({
  aiRef,
  openProcessor,
  prepareAi = false,
}: {
  aiRef?: React.RefObject<AiKeyboard | null>;
  openProcessor?: (target: ProcessorTarget) => void;
  prepareAi?: boolean;
} = {}) {
  const { t } = useLanguage();
  const connection = useContext(ConnectionContext);
  const keyboardLayoutContext = useContext(KeyboardLayoutContext);
  const osLayoutLabel = t(getLayoutLabel(keyboardLayoutContext.layout));
  const shortOsLayoutLabel =
    keyboardLayoutContext.layout === "US_JP"
      ? "US (JP)"
      : keyboardLayoutContext.layout === "US"
        ? "US"
        : osLayoutLabel;
  const keymap = useKeymap();
  const physicalLayoutModules = usePhysicalLayoutModules();
  const encoderRef = useRef<EncoderEditor | null>(null);

  // Defer macro loading (see the effect below): the macro list is only needed
  // to label macro keys, not to paint the preview, so we don't let its RPCs
  // compete with the keymap load. autoLoad:false suppresses the on-mount fetch.
  const runtimeMacro = useRuntimeMacro({ autoLoad: false });
  const runtimeCombo = useRuntimeCombo({ autoLoad: false });
  const { isAvailable: isComboAvailable, reload: reloadRuntimeCombos } =
    runtimeCombo;
  const inputStream = useInputStream();
  // Snapshots the keymap into IndexedDB after every full load, and drives the
  // "restore a previous version" flow behind the reset dropdown.
  const versionHistory = useKeymapVersionHistory(keymap, t);
  const isTabActive = useIsTabActive();
  const runtimeTapDance = useRuntimeTapDance(
    (isTabActive || prepareAi) && keymap.isFullyLoaded,
  );
  const [runtimeActionBusy, setRuntimeActionBusy] = useState(false);
  const [runtimeView, setRuntimeView] = useState<RuntimeView | null>(null);
  const [tapDanceSlot, setTapDanceSlot] = useState<number | null>(null);
  const closeRuntimeEditor = () => {
    setRuntimeView(null);
  };
  const mobile = useMobileLayout();
  const pageRef = useRef<HTMLDivElement>(null);
  // Proactive lock state: the fast-keymap subsystem is unsecured, so the keymap
  // is viewable while Studio is locked. We use this to (a) show a lock badge in
  // place of Save/Reset and (b) prompt for unlock the moment the user tries to
  // edit — rather than letting the edit fail and then reacting.
  const { locked } = useStudioLockState();
  // Proactive unlock gate (opens the shared unlock modal); the reactive
  // fail→modal→retry path is handled inside useKeymap via runWithUnlock.
  const { requireUnlock: requireUnlocked } = useStudioUnlock();

  const [selectorMode, setSelectorMode] = useState<"modal" | "floating">(() => {
    try {
      const savedMode = localStorage.getItem("keymapSelectorMode");
      if (savedMode === "floating" || savedMode === "modal") return savedMode;
    } catch {
      // Use the viewport default when preferences cannot be read.
    }
    return mobile ? "floating" : "modal";
  });
  const [autoAdvance, setAutoAdvance] = useState(() => {
    try {
      return localStorage.getItem("keymapAutoAdvance") !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("keymapAutoAdvance", String(autoAdvance));
    } catch {
      /* Storage may be disabled. */
    }
  }, [autoAdvance]);
  const [isApplyingBinding, setIsApplyingBinding] = useState(false);
  const applyingBindingRef = useRef(false);
  const selectionRevision = useRef(0);
  const [encoderTarget, setEncoderTarget] = useState<EncoderTarget | null>(
    null,
  );
  const closeSelector = useCallback(() => {
    selectionRevision.current += 1;
    setShowKeycodeSelector(false);
    setEncoderTarget(null);
    setSelectedKeyPosition(null);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("keymapSelectorMode", selectorMode);
    } catch {
      /* Storage may be disabled. */
    }
  }, [selectorMode]);

  // Local UI state
  const [selectedLayerIndex, setSelectedLayerIndex] = useState(0);
  // Discard, Reload and history restoration can replace the layer list without
  // going through a layer handler. Reconcile before committing the preview and
  // controls; an empty list resets selection for the next successful load.
  const lastLayerIndex = Math.max(0, (keymap.keymap?.layers.length ?? 0) - 1);
  if (selectedLayerIndex > lastLayerIndex) {
    setSelectedLayerIndex(lastLayerIndex);
  }
  const [selectedKeyPosition, setSelectedKeyPosition] = useState<number | null>(
    null,
  );
  const [showKeycodeSelector, setShowKeycodeSelector] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [runtimeStatus, setRuntimeStatus] = useState<string | null>(null);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [showResetDialog, setShowResetDialog] = useState(false);
  const [isEditingLayers, setIsEditingLayers] = useState(false);
  const [isMovingLayer, setIsMovingLayer] = useState(false);
  const movingLayerRef = useRef(false);
  const [renameLayerId, setRenameLayerId] = useState<number | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [showRenameDialog, setShowRenameDialog] = useState(false);
  // Popup listing the device's deleted (restorable) layers, opened from the
  // restore button in the layer toolbar.
  const [showRestoreMenu, setShowRestoreMenu] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameError, setRenameError] = useState(false);
  const renamingRef = useRef(false);
  const renameInputRef = useRef<HTMLInputElement>(null);
  // Guards the deferred macro load so it fires once per keymap load; reset when
  // a new load starts (see the effect below).
  const macrosRequestedRef = useRef(false);
  const combosRequestedRef = useRef(false);
  const [showComboEditor, setShowComboEditor] = useState(false);
  const [showComboBindingSelector, setShowComboBindingSelector] =
    useState(false);
  const [sharedFloatingPosition, setSharedFloatingPosition] =
    useState<FloatingWindowPosition>();
  const comboEditor = useComboEditor({
    immediate: true,
    runtimeCombo,
    keymap,
    requireUnlocked,
    t,
    onComboSelected: () => {},
  });

  const openComboEditor = useCallback(
    (combo: Combo) => {
      closeSelector();
      comboEditor.selectCombo(combo);
      setShowComboEditor(true);
    },
    [closeSelector, comboEditor],
  );
  const openComboBinding = useCallback(
    (combo: Combo) => {
      closeSelector();
      comboEditor.selectCombo(combo);
      setShowComboBindingSelector(true);
    },
    [closeSelector, comboEditor],
  );
  const returnToComboEditor = useCallback(() => {
    setShowComboBindingSelector(false);
    setShowComboEditor(true);
  }, []);
  const handleCreateCombo = useCallback(async () => {
    if (await comboEditor.handleNewCombo()) setShowComboEditor(true);
  }, [comboEditor]);
  // Get current layer
  const currentLayer = useMemo(() => {
    if (!keymap.keymap?.layers) return null;
    return keymap.keymap.layers[selectedLayerIndex] ?? null;
  }, [keymap.keymap?.layers, selectedLayerIndex]);

  // Get current physical layout
  const currentLayout = useMemo(() => {
    if (!keymap.physicalLayouts?.layouts) return null;
    const index = keymap.physicalLayouts.activeLayoutIndex;
    return keymap.physicalLayouts.layouts[index] ?? null;
  }, [keymap.physicalLayouts]);

  // Layers for the selector
  const layersForSelector = useMemo(() => {
    if (!keymap.keymap?.layers) return [];
    return keymap.keymap.layers.map((l) => ({ id: l.id, name: l.name }));
  }, [keymap.keymap?.layers]);

  const handleMacroAutoSelected = useCallback(() => undefined, []);

  const macroEditor = useMacroEditor({
    immediate: true,
    runtimeMacro,
    keymap,
    layers: layersForSelector,
    keyboardLayout: keyboardLayoutContext.layout,
    requireUnlocked,
    t,
    canMaintainSelection: runtimeView === "macro" && !runtimeActionBusy,
    onAutoSelected: handleMacroAutoSelected,
  });
  const handleOpenMacroEditor = useCallback(
    async (slot?: number) => {
      if (!requireUnlocked()) return;
      macroEditor.clearSelection();
      if (slot === undefined) {
        if (!(await macroEditor.handleCreateMacro())) return;
      } else {
        const macro = runtimeMacro.macros.find((entry) => entry.slot === slot);
        if (!macro) return;
        macroEditor.selectMacro(macro);
      }
      setRuntimeView("macro");
    },
    [macroEditor, requireUnlocked, runtimeMacro.macros],
  );

  const [hallOnlyStream, setHallOnlyStream] = useState(false);
  const streaming = inputStream.isAvailable
    ? inputStream.isEnabled
    : hallOnlyStream;
  const [calibration, setCalibration] = useState<number | null>(null);
  const hallLayout = keymap.physicalLayouts?.activeLayoutIndex ?? 0;
  const hallActive =
    isTabActive &&
    !locked &&
    connection.isConnected &&
    keymap.isFullyLoaded &&
    !!currentLayout;
  const hall = useHallScan(
    hallActive && calibration === null,
    hallLayout,
    currentLayout?.keys.length ?? 0,
    streaming,
  );
  const [hallTarget, setHallTarget] = useState<{
    session: typeof hall.session;
    position: number | null;
  } | null>(null);
  useEffect(() => {
    if (!hallActive || !hall.available || calibration !== hallLayout)
      setCalibration(null);
    if (!hallActive || !hall.available) setHallOnlyStream(false);
  }, [hallActive, hall.available, calibration, hallLayout]);
  const hallPosition = hallTarget?.position;
  const hallKey =
    hallPosition != null ? hall.current?.keys.get(hallPosition) : undefined;
  const hallValue =
    hallPosition === null ? hall.current?.global : hallKey?.value;
  const hallLabel =
    hallPosition == null
      ? t("Global threshold")
      : t("Key position {{position}}: {{binding}}", {
          position: hallPosition,
          binding: formatBehaviorBinding(
            currentLayer?.bindings[hallPosition],
            keymap.behaviors.get(
              currentLayer?.bindings[hallPosition]?.behaviorId ?? -1,
            ) ?? null,
            {
              layers: layersForSelector,
              keyboardLayout: keyboardLayoutContext.layout,
              runtimeMacros: runtimeMacro.macros,
            },
          ),
        });
  function editHall(position: number | null) {
    if (requireUnlocked()) setHallTarget({ session: hall.session, position });
  }
  // Get current binding for selected key
  const currentBinding = useMemo(() => {
    if (selectedKeyPosition === null || !currentLayer) return null;
    return currentLayer.bindings[selectedKeyPosition] ?? null;
  }, [selectedKeyPosition, currentLayer]);

  const selectorTargetLabel = useMemo(() => {
    if (selectedKeyPosition === null || !currentLayer) return undefined;
    const binding = formatBehaviorBinding(
      currentBinding ?? undefined,
      currentBinding
        ? (keymap.behaviors.get(currentBinding.behaviorId) ?? null)
        : null,
      {
        layers: layersForSelector,
        keyboardLayout: keyboardLayoutContext.layout,
        runtimeMacros: runtimeMacro.macros,
      },
    );
    return `${currentLayer.name} · ${t(
      "Key position {{position}}: {{binding}}",
      {
        position: selectedKeyPosition,
        binding,
      },
    )}`;
  }, [
    currentBinding,
    currentLayer,
    keymap.behaviors,
    keyboardLayoutContext.layout,
    layersForSelector,
    runtimeMacro.macros,
    selectedKeyPosition,
    t,
  ]);

  // `requireUnlocked` (from the shared unlock gate) guards an edit action: if
  // Studio is locked it opens the unlock modal and returns false so the caller
  // bails out. `unknown` lock state is treated as unlocked (optimistic) — a
  // rare edit during that brief window still surfaces the modal reactively when
  // the request fails (see useKeymap's runWithUnlock).
  //
  // `withUnlock` wraps an edit behind that gate *and* resumes it after unlock:
  // run the action now if unlocked, otherwise hand it to the modal so it
  // replays the exact operation the user attempted once they unlock — instead
  // of silently dropping the click.
  const withUnlock = useCallback(
    (action: () => void | Promise<void>) => {
      if (!requireUnlocked(action)) return;
      return action();
    },
    [requireUnlocked],
  );

  // Handle key click
  const handleKeyClick = useCallback(
    (keyPosition: number) =>
      withUnlock(() => {
        selectionRevision.current += 1;
        setShowComboBindingSelector(false);
        setEncoderTarget(null);
        setSelectedKeyPosition(keyPosition);
        setShowKeycodeSelector(true);
      }),
    [withUnlock],
  );

  // Handle key reset
  const handleKeyReset = useCallback(
    (keyPosition: number) =>
      withUnlock(async () => {
        if (!currentLayer) return;
        await keymap.resetBinding(currentLayer.id, keyPosition);
      }),
    [currentLayer, keymap, withUnlock],
  );

  // Handle key reset-to-default (in-memory edit; becomes an unsaved change)
  const handleKeyResetToDefault = useCallback(
    (keyPosition: number) =>
      withUnlock(async () => {
        if (!currentLayer) return;
        await keymap.resetBindingToDefault(currentLayer.id, keyPosition);
      }),
    [currentLayer, keymap, withUnlock],
  );

  // Handle binding selection
  const handleBindingSelect = useCallback(
    (binding: BehaviorBinding) =>
      withUnlock(async () => {
        if (!currentLayer || selectedKeyPosition === null) return;
        if (applyingBindingRef.current) return;
        applyingBindingRef.current = true;
        setIsApplyingBinding(true);
        const revision = selectionRevision.current;
        try {
          const success = await keymap.setBinding(
            currentLayer.id,
            selectedKeyPosition,
            binding,
          );
          if (!success || revision !== selectionRevision.current) return;
          if (selectorMode === "floating" && !autoAdvance) return;
          const count = Math.min(
            currentLayer.bindings.length,
            currentLayout?.keys.length ?? 0,
          );
          if (selectorMode === "floating" && selectedKeyPosition + 1 < count) {
            setSelectedKeyPosition(selectedKeyPosition + 1);
          } else {
            closeSelector();
          }
        } finally {
          applyingBindingRef.current = false;
          setIsApplyingBinding(false);
        }
      }),
    [
      currentLayer,
      currentLayout,
      selectedKeyPosition,
      selectorMode,
      autoAdvance,
      keymap,
      withUnlock,
      closeSelector,
    ],
  );

  useEffect(() => {
    closeSelector();
  }, [
    selectedLayerIndex,
    currentLayer?.id,
    currentLayout,
    connection.isConnected,
    isTabActive,
    closeSelector,
  ]);

  const hasComboChanges =
    runtimeCombo.hasPendingChanges ||
    comboEditor.modifiedIndices.size > 0 ||
    comboEditor.globalModifiedFields.size > 0;
  const hasMacroChanges =
    runtimeMacro.hasUnsavedChanges || macroEditor.isMemoryWritePending;
  const hasUnsavedChanges =
    keymap.hasUnsavedChanges ||
    hasComboChanges ||
    hasMacroChanges ||
    runtimeTapDance.hasUnsavedChanges;
  const runtimeSaveBlocked =
    runtimeTapDance.busy ||
    runtimeCombo.isLoading ||
    (runtimeMacro.isLoading && !macroEditor.isMemoryWritePending) ||
    !!macroEditor.encodedSizeError ||
    !!macroEditor.stringConversionError;

  // Flush queued RAM writes before persisting each changed domain.
  const handleSave = useCallback(async () => {
    if (isSaving || runtimeSaveBlocked || !requireUnlocked()) return false;
    if (
      keymap.hasUnsavedChanges &&
      keymap.isFullyLoaded &&
      keymap.keymap &&
      !keymap.keymap.layers.some((layer) =>
        layer.bindings.some(({ behaviorId }) =>
          /^studio[ _]unlock$/i.test(
            keymap.behaviors.get(behaviorId)?.displayName ?? "",
          ),
        ),
      ) &&
      !window.confirm(
        t(
          "No key is assigned to Studio Unlock. If you save, you may be unable to unlock your keyboard from DYA Studio again. Save anyway?",
        ),
      )
    ) {
      return false;
    }
    setIsSaving(true);
    setRuntimeStatus(null);
    const macroChanged = hasMacroChanges;
    const comboChanged = isComboAvailable && hasComboChanges;
    const tapDanceChanged = runtimeTapDance.hasUnsavedChanges;
    let comboCount = 0;
    try {
      if (!(await macroEditor.flushPendingWrites())) return false;
      if ((await comboEditor.flushPendingWrites()) === false) return false;
      if (hasMacroChanges) {
        if (!(await runtimeMacro.saveMacros())) return false;
        macroEditor.clearGlobalModified();
      }
      if (
        runtimeTapDance.hasUnsavedChanges &&
        !(await runtimeTapDance.saveChanges())
      )
        return false;
      if (keymap.hasUnsavedChanges) {
        if (!(await keymap.saveChanges())) return false;
      }
      if (isComboAvailable && hasComboChanges) {
        const status = await runtimeCombo.saveChanges();
        if (!status) return false;
        comboEditor.clearModified();
        comboCount = status.affectedCount;
      }
      const messages: string[] = [];
      if (macroChanged || comboChanged)
        messages.push(
          macroChanged
            ? comboChanged
              ? t("Saved runtime macros and {{count}} runtime combo changes.", {
                  count: comboCount,
                })
              : t("Saved runtime macro changes.")
            : t("Saved {{count}} runtime combo changes.", {
                count: comboCount,
              }),
        );
      if (tapDanceChanged) messages.push(t("Saved runtime tapdance changes."));
      setRuntimeStatus(messages.join(" ") || null);
      return true;
    } finally {
      setIsSaving(false);
    }
  }, [
    comboEditor,
    hasComboChanges,
    isComboAvailable,
    keymap,
    runtimeCombo,
    macroEditor,
    runtimeMacro,
    runtimeTapDance,
    hasMacroChanges,
    isSaving,
    runtimeSaveBlocked,
    t,
    requireUnlocked,
  ]);

  // Re-read the keymap from the keyboard. The page keeps its state across tab
  // switches now, so this is the way to pick up changes made outside the app
  // (or to retry after a failed load). Unsaved edits are staged on the device
  // itself, so a reload shows them again rather than dropping them.
  const handleReload = useCallback(() => {
    void keymap.loadKeymapData();
  }, [keymap]);

  // Discard restores each editing domain to its last flash-saved values.
  const handleDiscard = useCallback(
    async (confirmed = false) => {
      if (
        !confirmed &&
        !confirm(t("Are you sure you want to discard all changes?"))
      )
        return false;
      setIsDiscarding(true);
      setRuntimeStatus(null);
      try {
        comboEditor.cancelPendingWrites();
        macroEditor.cancelPendingWrites();
        if (runtimeMacro.isAvailable) {
          if (!(await runtimeMacro.discardMacros())) return false;
          macroEditor.clearGlobalModified();
          await macroEditor.reloadLoadedMacro();
        }
        if (
          runtimeTapDance.isAvailable &&
          !(await runtimeTapDance.discardChanges())
        )
          return false;
        closeRuntimeEditor();
        const [keys, combos] = await Promise.all([
          keymap.hasUnsavedChanges
            ? keymap.discardChanges()
            : Promise.resolve(true),
          isComboAvailable && hasComboChanges
            ? runtimeCombo.discardChanges()
            : Promise.resolve(null),
        ]);
        if (!keys || (isComboAvailable && hasComboChanges && !combos))
          return false;
        comboEditor.clearModified();
        setShowComboEditor(false);
        setEncoderTarget(null);
        setShowComboBindingSelector(false);
        return true;
      } finally {
        setIsDiscarding(false);
      }
    },
    [
      comboEditor,
      hasComboChanges,
      isComboAvailable,
      keymap,
      runtimeCombo,
      t,
      macroEditor,
      runtimeMacro,
      runtimeTapDance,
    ],
  );

  // Reset combines the keymap's built-in defaults with every currently known
  // runtime-combo slot, then persists both domains to flash.
  const handleResetToDefault = useCallback(
    () =>
      withUnlock(async () => {
        setIsResetting(true);
        try {
          const keymapReset = await keymap.resetToDefault();
          const combosReset = isComboAvailable
            ? (
                await Promise.all(
                  [...runtimeCombo.combos].map((combo) =>
                    runtimeCombo.resetCombo(combo.index),
                  ),
                )
              ).every(Boolean)
            : true;
          let combosSaved = true;
          if (isComboAvailable) {
            combosSaved =
              combosReset && Boolean(await runtimeCombo.saveChanges());
          }
          if (keymapReset && combosSaved) {
            comboEditor.clearModified();
            setShowResetDialog(false);
          }
        } finally {
          setIsResetting(false);
        }
      }),
    [comboEditor, isComboAvailable, keymap, runtimeCombo, withUnlock],
  );

  // Keep the preview on the same stable layer ID when its ordered index changes.
  const handleMoveLayer = useCallback(
    async (from: number, to: number) => {
      if (movingLayerRef.current || from === to) return;
      movingLayerRef.current = true;
      setIsMovingLayer(true);
      try {
        await withUnlock(async () => {
          // The protocol swaps two indexes. Move through adjacent positions
          // so a drop across several tabs inserts the layer at the drop point.
          const step = to > from ? 1 : -1;
          for (let index = from; index !== to; index += step) {
            const next = index + step;
            if (!(await keymap.moveLayer(index, next))) break;
            setSelectedLayerIndex((selected) =>
              selected === index ? next : selected === next ? index : selected,
            );
          }
        });
      } finally {
        movingLayerRef.current = false;
        setIsMovingLayer(false);
      }
    },
    [keymap, withUnlock],
  );

  // Handle add layer
  const handleAddLayer = useCallback(
    () =>
      withUnlock(async () => {
        const result = await keymap.addLayer();
        if (result) {
          // Select the new layer
          setSelectedLayerIndex(result.index);
        }
      }),
    [keymap, withUnlock],
  );

  useImperativeHandle(aiRef, () => ({
    get encoders() {
      return encoderRef.current;
    },
    keymap,
    hasUnsavedChanges,
    selectLayer: setSelectedLayerIndex,
    saveKeymap: handleSave,
    discardKeymap: () => handleDiscard(true),
    selectedLayerIndex,
    macro: runtimeMacro,
    combo: runtimeCombo,
    dance: runtimeTapDance,
    busy:
      isSaving ||
      isDiscarding ||
      isResetting ||
      versionHistory.isBusy ||
      isApplyingBinding ||
      isRenaming ||
      runtimeActionBusy ||
      macroEditor.isMemoryWritePending ||
      comboEditor.hasPendingWrites ||
      runtimeMacro.isLoading ||
      runtimeCombo.isLoading ||
      runtimeTapDance.busy,
    editing: !!runtimeView || showComboEditor || showRenameDialog,
  }));

  // Handle delete layer
  const handleDeleteLayer = useCallback(
    (index: number) =>
      withUnlock(async () => {
        if (!keymap.keymap?.layers || keymap.keymap.layers.length <= 1) return;
        if (!confirm(t("Are you sure you want to delete this layer?"))) return;

        const remainingCount = keymap.keymap.layers.length - 1;
        const success = await keymap.removeLayer(index);
        if (success) {
          setSelectedLayerIndex((selected) =>
            selected > index
              ? selected - 1
              : selected === index
                ? Math.min(index, remainingCount - 1)
                : selected,
          );
        }
      }),
    [keymap, t, withUnlock],
  );

  // Handle restore of a single deleted layer (picked from the restore popup).
  // Restores the chosen layer id at the end of the layer list and selects it.
  const handleRestoreLayer = useCallback(
    (layerId: number) => {
      setShowRestoreMenu(false);
      withUnlock(async () => {
        const atIndex = keymap.keymap?.layers.length ?? 0;
        const layer = await keymap.restoreLayer(layerId, atIndex);
        if (layer) {
          setSelectedLayerIndex(atIndex);
        }
      });
    },
    [keymap, withUnlock],
  );

  // Handle "restore all": restore every deleted layer in id order, appending
  // each to the end. removedLayerIds is snapshotted first since it shrinks as
  // each restore completes, and atIndex is advanced manually (the closure's
  // keymap.layers length is the render snapshot, so it doesn't grow mid-loop).
  const handleRestoreAllLayers = useCallback(() => {
    setShowRestoreMenu(false);
    withUnlock(async () => {
      const ids = [...keymap.removedLayerIds];
      if (ids.length === 0) return;
      let atIndex = keymap.keymap?.layers.length ?? 0;
      for (const layerId of ids) {
        const layer = await keymap.restoreLayer(layerId, atIndex);
        if (layer) atIndex += 1;
      }
      if (atIndex > 0) setSelectedLayerIndex(atIndex - 1);
    });
  }, [keymap, withUnlock]);

  // Handle open rename dialog
  const handleOpenRenameDialog = useCallback(
    (index: number) =>
      withUnlock(() => {
        if (!keymap.keymap?.layers) return;
        const layer = keymap.keymap.layers[index];
        if (!layer) return;
        setRenameLayerId(layer.id);
        setRenameValue(layer.name);
        setRenameError(false);
        setShowRenameDialog(true);
      }),
    [keymap.keymap?.layers, withUnlock],
  );

  // Handle rename confirm
  const handleRenameConfirm = useCallback(async () => {
    if (renamingRef.current || !renameValue) return;
    if (!keymap.keymap?.layers) return;
    const layer = keymap.keymap.layers.find(
      (layer) => layer.id === renameLayerId,
    );
    if (!layer) return;
    renamingRef.current = true;
    setIsRenaming(true);
    setRenameError(false);
    try {
      if (await keymap.setLayerName(layer.id, renameValue)) {
        setShowRenameDialog(false);
      } else {
        setRenameError(true);
      }
    } catch {
      setRenameError(true);
    } finally {
      renamingRef.current = false;
      setIsRenaming(false);
    }
  }, [keymap, renameLayerId, renameValue]);

  useEffect(() => {
    if (
      isEditingLayers ||
      inputStream.activeLayerIndex === null ||
      !keymap.keymap?.layers[inputStream.activeLayerIndex]
    ) {
      return;
    }

    setSelectedLayerIndex(inputStream.activeLayerIndex);
  }, [inputStream.activeLayerIndex, keymap.keymap?.layers, isEditingLayers]);

  // Stream mode highlights (and beeps on) every key press, which only makes
  // sense while the Keymap tab is on screen. The page stays mounted when you
  // switch tabs, so turn the stream off on the way out instead of letting it
  // keep chirping in the background.
  const { isEnabled: isStreamEnabled, toggleStream } = inputStream;
  useEffect(() => {
    if (!isTabActive && isStreamEnabled) {
      void toggleStream();
    }
  }, [isTabActive, isStreamEnabled, toggleStream]);

  // Load the runtime-macro list as the FINAL step of the keymap tab load: only
  // after the keymap has fully loaded (preview + background behaviors/layers) so
  // the macro RPCs (list_macros / get_macro_global_settings) run last instead of
  // competing with the preview. Fires once per load; reset when a load restarts.
  const { isAvailable: isMacroAvailable, loadMacros: loadRuntimeMacros } =
    runtimeMacro;
  useEffect(() => {
    if (keymap.isLoading) {
      macrosRequestedRef.current = false;
      return;
    }
    if (
      keymap.isFullyLoaded &&
      isMacroAvailable &&
      !macrosRequestedRef.current
    ) {
      macrosRequestedRef.current = true;
      void loadRuntimeMacros();
    }
  }, [
    keymap.isLoading,
    keymap.isFullyLoaded,
    isMacroAvailable,
    loadRuntimeMacros,
  ]);

  useEffect(() => {
    if (keymap.isLoading) {
      combosRequestedRef.current = false;
      return;
    }
    if (
      keymap.isFullyLoaded &&
      isComboAvailable &&
      !combosRequestedRef.current
    ) {
      combosRequestedRef.current = true;
      void reloadRuntimeCombos();
    }
  }, [
    keymap.isLoading,
    keymap.isFullyLoaded,
    isComboAvailable,
    reloadRuntimeCombos,
  ]);

  useEffect(() => {
    if (!isTabActive) {
      setShowComboEditor(false);
      setShowComboBindingSelector(false);
      comboEditor.clearSelection();
    } else if (combosRequestedRef.current && isComboAvailable) {
      void runtimeCombo.loadCombos();
    }
    // Reload runtime combos when returning to the retained page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTabActive]);

  const sheetOpen =
    selectorMode === "floating" &&
    isTabActive &&
    connection.isConnected &&
    (showKeycodeSelector || showComboBindingSelector || encoderTarget !== null);
  useLayoutEffect(() => {
    if (sheetOpen && mobile && pageRef.current) pageRef.current.scrollTop = 0;
  }, [sheetOpen, mobile]);

  useLayoutEffect(() => {
    if (
      !sheetOpen ||
      !showKeycodeSelector ||
      !autoAdvance ||
      selectedKeyPosition === null
    )
      return;
    // Reveal only as far as needed in each scrollable ancestor, including the
    // preview's horizontal scroller and the workspace above a mobile sheet.
    // Do not focus the preview or queue scroll animations.
    pageRef.current
      ?.querySelector<HTMLElement>(
        `[data-key-position="${selectedKeyPosition}"]`,
      )
      ?.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
        behavior: "instant",
      });
  }, [
    sheetOpen,
    showKeycodeSelector,
    autoAdvance,
    selectedKeyPosition,
    mobile,
  ]);

  const modeSwitch =
    selectorMode === "floating" ? (
      <EditorTooltip
        content={t("Edit in a dialog that covers the keyboard preview")}
      >
        <button
          type="button"
          className="p-1 rounded hover:bg-[var(--color-border)]"
          aria-label={t("Dialog mode")}
          onClick={() => setSelectorMode("modal")}
        >
          <IconArrowsMaximize size={16} />
        </button>
      </EditorTooltip>
    ) : (
      <EditorTooltip
        content={t(
          mobile
            ? "Edit in a bottom sheet below the keyboard preview"
            : "Edit beside the keyboard preview while keeping it visible",
        )}
      >
        <button
          type="button"
          className="inline-flex items-center gap-1.5 p-1 sm:px-2 rounded hover:bg-[var(--color-border)]"
          aria-label={t(mobile ? "Sheet mode" : "Floating mode")}
          onClick={() => setSelectorMode("floating")}
        >
          <IconAppWindow size={16} />
          <span className="hidden whitespace-nowrap text-xs sm:inline">
            {t("Floating mode")}
          </span>
        </button>
      </EditorTooltip>
    );

  return createElement(
    RuntimeBehaviorContext.Provider,
    { value: { macro: runtimeMacro, tapDance: runtimeTapDance } },
    <div
      ref={pageRef}
      data-mobile-sheet-open={sheetOpen}
      className="keymap-page app-page p-4 sm:p-6 h-full"
    >
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="keymap-before-layers page-header flex flex-wrap items-center justify-between gap-x-6 gap-y-4 mb-6">
          <div className="flex items-center gap-3">
            <div className="hidden sm:block p-2 rounded-lg bg-[var(--color-electric)]/10 border border-[var(--color-electric)]/20">
              <IconKeyboard
                size={24}
                className="text-[var(--color-electric)]"
              />
            </div>
            <div>
              <h1 className="text-xl font-medium text-[var(--color-text)]">
                {t("Keymap")}
              </h1>
              <p className="page-header-description text-sm text-[var(--color-text-muted)]">
                {t("Configure key bindings and layers")}
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          {connection.isConnected && keymap.keymap && (
            <div className="page-header-actions keymap-actions flex flex-wrap items-center gap-2">
              {/* Reading is allowed while locked, so Reload sits outside the
                  lock branch below. */}
              <ResponsiveButton
                label={t("Reload")}
                className="btn-ghost text-sm flex items-center gap-1.5 flex-shrink-0"
                onClick={handleReload}
                disabled={keymap.isLoading}
                title={t("Reload the keymap from the keyboard")}
              >
                <IconRefresh
                  size={16}
                  className={keymap.isLoading ? "animate-spin" : undefined}
                />
              </ResponsiveButton>
              {/* When Studio is locked, editing is disabled — show a lock badge
                  (click to unlock) instead of the Save / Reset controls. */}
              {locked ? (
                <button
                  type="button"
                  onClick={() => requireUnlocked()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium flex-shrink-0 border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 text-[var(--color-warning)] hover:bg-[var(--color-warning)]/20 transition-colors"
                  title={t("Studio is locked — click to unlock")}
                >
                  <IconLock size={16} />
                  {t("Locked")}
                </button>
              ) : (
                <>
                  {/* Reset, Discard and every captured version live in one
                      dropdown — see ResetVersionMenu. */}
                  <div className="flex-shrink-0">
                    <ResetVersionMenu
                      title={t(
                        "Restore the keymap to a previous version or its defaults",
                      )}
                      versions={versionHistory.versions}
                      onSelectVersion={versionHistory.selectVersion}
                      disabled={keymap.isLoading}
                      isBusy={
                        isResetting || isDiscarding || versionHistory.isBusy
                      }
                      resetToDefault={{
                        description: keymap.isFastKeymapAvailable
                          ? t(
                              "Restores the keyboard's built-in default keymap and writes it to flash immediately.",
                            )
                          : t(
                              'This keyboard cannot reset the keymap on its own. To clear the keymap, use "Reset all settings" in the Settings tab, which restores every setting to its firmware default.',
                            ),
                        onSelect: () => setShowResetDialog(true),
                        disabled:
                          !keymap.isFastKeymapAvailable ||
                          isResetting ||
                          keymap.isLoading,
                      }}
                      discard={{
                        description: t(
                          "Drops unsaved keymap, macro, combo and tapdance edits in keyboard memory, then reloads their saved values.",
                        ),
                        onSelect: () => void handleDiscard(),
                        disabled: !hasUnsavedChanges || isDiscarding,
                      }}
                    />
                  </div>
                  <KeymapSharingMenu
                    keyboardRevision={JSON.stringify([
                      keymap.keymap,
                      runtimeCombo.combos,
                      runtimeCombo.globalSettings,
                      runtimeMacro.macros,
                      runtimeMacro.globalSettings,
                      runtimeTapDance.entries,
                      runtimeTapDance.globalSettings,
                      comboEditor.hasPendingWrites,
                    ])}
                    beforeRead={async () => {
                      if (!(await macroEditor.flushPendingWrites()))
                        throw new Error(
                          t("Could not apply macro edits to memory."),
                        );
                      if ((await comboEditor.flushPendingWrites()) === false)
                        throw new Error(
                          t("Could not apply combo edits to memory."),
                        );
                    }}
                    disabled={
                      keymap.isLoading ||
                      isSaving ||
                      isResetting ||
                      isDiscarding
                    }
                    onApplied={async () => {
                      await keymap.loadKeymapData();
                      if (runtimeTapDance.isAvailable)
                        await runtimeTapDance.load();
                      if (isMacroAvailable) await loadRuntimeMacros();
                      if (isComboAvailable) {
                        await runtimeCombo.reload();
                        comboEditor.clearModified();
                      }
                    }}
                  />
                  <ResponsiveButton
                    label={t("Save")}
                    title={t(
                      "Save the currently applied keymap so it is kept after the keyboard restarts",
                    )}
                    className="btn-electric text-sm flex items-center gap-1.5"
                    onClick={handleSave}
                    disabled={
                      isSaving ||
                      !hasUnsavedChanges ||
                      keymap.isLoading ||
                      runtimeSaveBlocked ||
                      Boolean(comboEditor.validationError && showComboEditor)
                    }
                  >
                    {isSaving ? (
                      <IconLoader2 size={16} className="animate-spin" />
                    ) : (
                      <IconDeviceFloppy size={16} />
                    )}
                  </ResponsiveButton>
                </>
              )}
            </div>
          )}
        </div>

        {/* Not Connected State */}
        {!connection.isConnected && (
          <div className="keymap-before-layers glass-card p-6 text-center">
            <p className="text-sm text-[var(--color-text-muted)]">
              {t("Connect your keyboard to edit keymaps")}
            </p>
          </div>
        )}

        {/* Error State (unlock errors are handled by the shared unlock modal) */}
        {keymap.error && (
          <div
            role="alert"
            className="keymap-before-layers glass-card p-4 mb-4 border-red-500/20 bg-red-500/10 flex items-center gap-3"
          >
            <IconAlertCircle size={20} className="text-red-400" />
            <p className="text-sm text-red-400">{t(keymap.error)}</p>
          </div>
        )}
        {hall.error && (
          <div role="alert" className="glass-card p-3 mb-3 text-sm">
            {t("Could not load magnetic switch data.")}{" "}
            <button type="button" className="underline" onClick={hall.retry}>
              {t("Retry")}
            </button>
          </div>
        )}
        {inputStream.error && (
          <div
            role="alert"
            className="keymap-before-layers glass-card p-4 mb-4 border-red-500/20 bg-red-500/10 flex items-center gap-3"
          >
            <IconAlertCircle size={20} className="text-red-400" />
            <p className="text-sm text-red-400">{t(inputStream.error)}</p>
            <button
              className="ml-auto text-xs text-red-300 hover:text-red-200"
              onClick={inputStream.clearError}
            >
              {t("Dismiss")}
            </button>
          </div>
        )}
        {/* Loading State */}
        {connection.isConnected && keymap.isLoading && (
          <LoadingIndicator
            className="keymap-before-layers mb-6"
            label={getKeymapLoadingLabel(t, keymap.loadingProgress)}
            current={keymap.loadingProgress?.current}
            total={keymap.loadingProgress?.total}
          />
        )}

        {/* Main Content */}
        {connection.isConnected && keymap.keymap && currentLayout && (
          <>
            {/* The same layer toolbar is used on desktop and mobile. */}
            <div
              className="keymap-layer-toolbar flex items-center gap-2 mb-4"
              data-editing={isEditingLayers}
            >
              <span className="keymap-layer-label text-sm font-medium text-[var(--color-text-muted)]">
                {t("Layer")}
              </span>
              <KeymapLayerTabs
                layers={keymap.keymap.layers}
                selectedIndex={selectedLayerIndex}
                editing={isEditingLayers}
                busy={isMovingLayer || keymap.isLoading}
                onSelect={setSelectedLayerIndex}
                onMove={handleMoveLayer}
                onRename={handleOpenRenameDialog}
                onDelete={handleDeleteLayer}
              />
              <div className="keymap-layer-actions ml-auto flex shrink-0 items-center gap-1">
                {isEditingLayers ? (
                  <>
                    <EditorTooltip
                      content={t("Add a layer for another set of key bindings")}
                    >
                      <button
                        type="button"
                        aria-label={t("Add new layer")}
                        className="keymap-layer-action"
                        onClick={handleAddLayer}
                        disabled={
                          isMovingLayer ||
                          keymap.isLoading ||
                          keymap.availableLayers <= keymap.keymap.layers.length
                        }
                      >
                        <IconPlus size={16} />
                      </button>
                    </EditorTooltip>
                    <Popover.Root
                      open={showRestoreMenu}
                      onOpenChange={setShowRestoreMenu}
                    >
                      <EditorTooltip
                        content={
                          <>
                            {keymap.removedLayerIds.length > 0
                              ? t(
                                  "Restore deleted layer ({{count}} available)",
                                  {
                                    count: keymap.removedLayerIds.length,
                                  },
                                )
                              : t("No deleted layers to restore")}
                          </>
                        }
                      >
                        <Popover.Trigger
                          asChild
                          disabled={
                            isMovingLayer ||
                            keymap.isLoading ||
                            keymap.removedLayerIds.length === 0
                          }
                        >
                          <button
                            className="keymap-layer-action keymap-layer-restore"
                            disabled={
                              isMovingLayer ||
                              keymap.isLoading ||
                              keymap.removedLayerIds.length === 0
                            }
                            aria-label={t("Restore deleted layer")}
                            aria-haspopup="menu"
                            aria-expanded={showRestoreMenu}
                          >
                            <IconRestore
                              size={16}
                              className="text-[var(--color-electric)]"
                            />
                            <IconChevronDown size={12} aria-hidden="true" />
                          </button>
                        </Popover.Trigger>
                      </EditorTooltip>

                      {showRestoreMenu && keymap.removedLayerIds.length > 0 && (
                        <Popover.Portal>
                          <Popover.Content
                            role="menu"
                            aria-label={t("Restore deleted layer")}
                            align="end"
                            sideOffset={4}
                            collisionPadding={8}
                            className="z-50 w-64 max-w-[calc(100vw-16px)] max-h-[min(16rem,var(--radix-popover-content-available-height))] overflow-y-auto rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-elevated)] shadow-xl py-1"
                          >
                            <button
                              role="menuitem"
                              className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-left text-[var(--color-electric)] hover:bg-[var(--color-border)]"
                              onClick={handleRestoreAllLayers}
                            >
                              <IconRestore size={14} />
                              {t("Restore all deleted layers ({{count}})", {
                                count: keymap.removedLayerIds.length,
                              })}
                            </button>
                            <div className="my-1 border-t border-[var(--color-border)]" />
                            {keymap.removedLayerIds.map((layerId) => (
                              <button
                                key={`restore-${layerId}`}
                                role="menuitem"
                                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-[var(--color-text-secondary)] hover:bg-[var(--color-border)] hover:text-[var(--color-text)]"
                                onClick={() => handleRestoreLayer(layerId)}
                              >
                                <IconRestore
                                  size={14}
                                  className="text-[var(--color-text-muted)]"
                                />
                                {t("Layer {{id}}", { id: layerId })}
                              </button>
                            ))}
                          </Popover.Content>
                        </Popover.Portal>
                      )}
                    </Popover.Root>
                    <ResponsiveButton
                      label={t("Finish editing")}
                      className="keymap-layer-action text-sm"
                      disabled={isMovingLayer}
                      onClick={() => {
                        setShowRestoreMenu(false);
                        setIsEditingLayers(false);
                      }}
                    >
                      <IconX size={16} />
                    </ResponsiveButton>
                  </>
                ) : (
                  <ResponsiveButton
                    label={t("Edit layers")}
                    className="keymap-layer-action keymap-layer-edit text-sm"
                    onClick={() =>
                      withUnlock(() => {
                        closeSelector();
                        setIsEditingLayers(true);
                      })
                    }
                  >
                    <IconPencil size={14} />
                  </ResponsiveButton>
                )}
              </div>
            </div>

            {/* Keyboard Layout */}
            {currentLayer && (
              <SensorRotationConfig
                aiRef={encoderRef}
                selector={{
                  target: isTabActive ? encoderTarget : null,
                  onChange: (target) => {
                    if (target) {
                      closeSelector();
                      setShowComboBindingSelector(false);
                    }
                    setEncoderTarget(target);
                  },
                  presentation: selectorMode,
                  toolbar: modeSwitch,
                  floatingPosition: sharedFloatingPosition,
                  onFloatingPositionChange: setSharedFloatingPosition,
                }}
                selectedLayerId={currentLayer.id}
                behaviors={keymap.behaviors}
                layers={layersForSelector}
                keyboardLayout={keyboardLayoutContext.layout}
                physicalLayout={physicalLayoutModules}
                openProcessor={openProcessor}
              >
                <div className="keymap-preview glass-card p-3 sm:p-6 relative">
                  <div className="mb-2 flex flex-nowrap items-center justify-between gap-2 sm:gap-3">
                    <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                      {(inputStream.isAvailable || hall.available) && (
                        <EditorTooltip
                          content={t(
                            "Highlight keys pressed on your keyboard when turned on",
                          )}
                        >
                          <label className="flex min-h-9 cursor-pointer flex-col justify-center items-center gap-0.5 text-[10px] leading-3 text-[var(--color-text-muted)] sm:min-h-8 sm:flex-row sm:gap-1.5 sm:text-xs">
                            <span>{t("Stream")}</span>
                            <Switch.Root
                              checked={streaming}
                              onCheckedChange={() =>
                                inputStream.isAvailable
                                  ? void inputStream.toggleStream()
                                  : requireUnlocked() &&
                                    setHallOnlyStream(!streaming)
                              }
                              disabled={
                                inputStream.isToggling || keymap.isLoading
                              }
                              aria-label={t("Toggle stream mode")}
                              className="relative h-4 w-7 shrink-0 rounded-full bg-[var(--color-border)] transition-colors data-[state=checked]:bg-[var(--color-electric)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-electric)] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Switch.Thumb className="block h-3 w-3 translate-x-0.5 rounded-full bg-white transition-transform data-[state=checked]:translate-x-3.5" />
                            </Switch.Root>
                          </label>
                        </EditorTooltip>
                      )}
                      {/* Status indicator: unsaved edits (neon), saved-but-
                    customized-from-default (electric/blue), or saved-and-stock
                    (muted). */}
                      <div
                        role="status"
                        aria-live="polite"
                        aria-atomic="true"
                        className="flex shrink-0 items-center gap-1.5 px-2 py-1 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-[10px] sm:text-xs"
                        title={
                          !keymap.hasUnsavedChanges &&
                          keymap.isKeymapChangedFromDefault
                            ? t("Saved — changed from the default keymap")
                            : undefined
                        }
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            keymap.hasUnsavedChanges
                              ? "bg-[var(--color-neon)]"
                              : keymap.isKeymapChangedFromDefault
                                ? "bg-[var(--color-electric)]"
                                : "bg-[var(--color-text-muted)]"
                          }`}
                        />
                        <span
                          className={
                            keymap.hasUnsavedChanges
                              ? "text-[var(--color-neon)]"
                              : keymap.isKeymapChangedFromDefault
                                ? "text-[var(--color-electric)]"
                                : "text-[var(--color-text-muted)]"
                          }
                        >
                          {keymap.hasUnsavedChanges
                            ? t("Unsaved changes")
                            : t("Saved")}
                        </span>
                      </div>
                    </div>
                    <div className="ml-auto min-w-0">
                      <Popover.Root>
                        <Popover.Trigger asChild>
                          <button
                            type="button"
                            aria-label={t("Layout and display")}
                            aria-description={`${t("Physical Layout")}: ${currentLayout.name || t("Physical Layout")}; ${t("OS Layout")}: ${osLayoutLabel}`}
                            className="flex h-9 max-w-full items-center gap-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-1.5 text-xs text-[var(--color-text-secondary)] transition-colors hover:border-[var(--color-electric)]/50 hover:text-[var(--color-text)] data-[state=open]:border-[var(--color-electric)]/50 sm:h-7 sm:gap-2 sm:px-2.5"
                          >
                            <IconKeyboard
                              size={14}
                              className="shrink-0 text-[var(--color-text-muted)] max-sm:mr-1.5 max-[360px]:hidden"
                            />
                            <span className="flex min-w-0 flex-col items-start gap-0.5 text-[10px] leading-3 sm:flex-row sm:items-center sm:gap-2 sm:text-xs sm:leading-normal">
                              <span
                                className="max-w-40 w-full truncate sm:w-auto"
                                title={
                                  currentLayout.name || t("Physical Layout")
                                }
                              >
                                {currentLayout.name || t("Physical Layout")}
                              </span>
                              <span
                                aria-hidden="true"
                                className="hidden h-3 w-px bg-[var(--color-border)] sm:block"
                              />
                              <span className="shrink-0 whitespace-nowrap">
                                <span className="text-[var(--color-text-muted)]">
                                  OS{" "}
                                </span>
                                {shortOsLayoutLabel}
                              </span>
                            </span>
                            <IconChevronDown
                              size={12}
                              className="shrink-0 text-[var(--color-text-muted)]"
                            />
                          </button>
                        </Popover.Trigger>
                        <Popover.Portal>
                          <Popover.Content
                            aria-label={t("Layout and display")}
                            align="end"
                            sideOffset={8}
                            collisionPadding={12}
                            className="keymap-layout-options z-50 w-72 max-w-[calc(100vw-24px)] space-y-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-elevated)] p-4 shadow-xl"
                          >
                            <h3 className="text-sm font-medium text-[var(--color-text)]">
                              {t("Layout and display")}
                            </h3>
                            {hall.available && (
                              <Popover.Close asChild>
                                <button
                                  type="button"
                                  className="text-sm text-left flex w-full justify-between gap-2 items-center rounded-lg border border-[var(--color-border)] p-2 hover:border-[var(--color-electric)]"
                                  disabled={!locked && !hall.current}
                                  onClick={() => editHall(null)}
                                >
                                  <span>
                                    {t("Magnetic switches")}
                                    <span className="block text-xs text-[var(--color-text-muted)]">
                                      {t("Global threshold")}
                                    </span>
                                  </span>
                                  <strong>
                                    {hall.current
                                      ? hall.current.global.primary + "%"
                                      : "—"}
                                  </strong>
                                </button>
                              </Popover.Close>
                            )}
                            {hall.available && (
                              <Popover.Close asChild>
                                <button
                                  type="button"
                                  className="text-sm w-full text-left border border-[var(--color-border)] p-2 rounded-lg hover:border-[var(--color-electric)]"
                                  onClick={() => {
                                    if (requireUnlocked())
                                      setCalibration(hallLayout);
                                  }}
                                >
                                  {t("Magnetic switch calibration")}
                                </button>
                              </Popover.Close>
                            )}
                            {/* Physical Layout Selector (if multiple layouts) */}
                            {keymap.physicalLayouts &&
                              keymap.physicalLayouts.layouts.length > 1 && (
                                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                                  <label
                                    htmlFor="keymap-physical-layout"
                                    className="text-xs text-[var(--color-text-muted)]"
                                  >
                                    {t("Physical Layout")}
                                  </label>
                                  <select
                                    id="keymap-physical-layout"
                                    value={
                                      keymap.physicalLayouts.activeLayoutIndex
                                    }
                                    onChange={(e) =>
                                      keymap.setActiveLayout(
                                        Number(e.target.value),
                                      )
                                    }
                                    className="select-field keymap-layout-select w-full min-w-0 text-xs"
                                  >
                                    {keymap.physicalLayouts.layouts.map(
                                      (layout, index) => (
                                        <option key={index} value={index}>
                                          {layout.name ||
                                            t("Layout {{id}}", {
                                              id: index + 1,
                                            })}
                                        </option>
                                      ),
                                    )}
                                  </select>
                                </div>
                              )}

                            {/* Keyboard Layout Selector */}
                            <div className="flex min-w-0 items-end gap-2">
                              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                                <label
                                  htmlFor="keymap-os-layout"
                                  className="text-xs text-[var(--color-text-muted)]"
                                >
                                  {t("OS Layout")}
                                </label>
                                <select
                                  id="keymap-os-layout"
                                  value={keyboardLayoutContext.layout}
                                  onChange={(e) =>
                                    keyboardLayoutContext.setLayout(
                                      e.target
                                        .value as import("../lib/keyboardLayouts").KeyboardLayoutType,
                                    )
                                  }
                                  className="select-field keymap-layout-select w-full min-w-0 text-xs"
                                >
                                  {getAvailableLayouts().map((layoutType) => (
                                    <option key={layoutType} value={layoutType}>
                                      {t(getLayoutLabel(layoutType))}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <>
                                {/* Tips: */}
                                <EditorTooltip
                                  content={
                                    <>
                                      <div className="mb-1 font-semibold text-[var(--color-electric)]">
                                        {t(
                                          "Choose OS's keyboard layout setting",
                                        )}
                                      </div>
                                      <ul className="list-disc pl-4 space-y-1">
                                        <li>
                                          {t(
                                            "This setting only affects the visual key labels in DYA Studio web UI.",
                                          )}
                                        </li>
                                        <li>
                                          {t(
                                            "Changing this does not update any firmware setting. The keyboard is detected as US regardless of this setting. Please change the layout setting in your OS if needed. For MacOS, USB connection is always detected as US and cannot be changed for now.",
                                          )}
                                        </li>
                                        <li>
                                          {t(
                                            "The selection is saved in your browser's local storage for now.",
                                          )}
                                        </li>
                                      </ul>
                                    </>
                                  }
                                >
                                  <button
                                    type="button"
                                    className="shrink-0 rounded-md p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                                    aria-label={t(
                                      "Choose OS's keyboard layout setting",
                                    )}
                                  >
                                    <IconInfoCircle size={16} />
                                  </button>
                                </EditorTooltip>
                              </>
                            </div>
                          </Popover.Content>
                        </Popover.Portal>
                      </Popover.Root>
                    </div>
                  </div>
                  <div className="relative hidden sm:block">
                    {inputStream.isEnabled && <BrowserKeyInputOverlay />}
                  </div>
                  <KeyboardLayout
                    touchDetails
                    layout={currentLayout}
                    layer={currentLayer}
                    layers={keymap.keymap.layers}
                    behaviors={keymap.behaviors}
                    selectedKey={selectedKeyPosition}
                    onKeyClick={handleKeyClick}
                    onKeyReset={handleKeyReset}
                    onKeyResetToDefault={handleKeyResetToDefault}
                    isBindingModified={keymap.isBindingModified}
                    isBindingOriginalKnown={keymap.isBindingOriginalKnown}
                    isBindingChangedFromDefault={
                      keymap.isBindingChangedFromDefault
                    }
                    getOriginalBinding={keymap.getOriginalBinding}
                    getDefaultBinding={keymap.getDefaultBinding}
                    keyboardLayout={keyboardLayoutContext.layout}
                    runtimeMacros={runtimeMacro.macros}
                    combos={isComboAvailable ? runtimeCombo.combos : []}
                    onComboClick={openComboBinding}
                    isActive={isTabActive}
                    onComboDrop={
                      !keymap.isFullyLoaded || runtimeCombo.isLoading
                        ? undefined
                        : (combo, positions) => {
                            if (!requireUnlocked()) return;
                            comboEditor.selectCombo(combo);
                            comboEditor.applyDraftChange(
                              {
                                ...comboToDraft(combo, keymap.behaviors),
                                keyPositions: positions,
                              },
                              true,
                            );
                          }
                    }
                    modules={
                      physicalLayoutModules.isAvailable
                        ? physicalLayoutModules.modules
                        : []
                    }
                    highlightedKeys={inputStream.highlightedKeys}
                    hall={hall.current}
                    onEditHall={editHall}
                    ariaLabel={t("Keyboard layout for {{layer}}", {
                      layer:
                        currentLayer.name ||
                        t("Layer {{id}}", { id: selectedLayerIndex }),
                    })}
                  />
                </div>
              </SensorRotationConfig>
            )}

            {physicalLayoutModules.error && (
              <div className="glass-card p-4 mt-4 border-yellow-500/20 bg-yellow-500/10 flex items-center gap-3">
                <div className="p-2">
                  <IconAlertTriangle size={24} />
                </div>
                <p className="text-sm">
                  {t(
                    "Physical layout module preview could not be loaded: {{error}}",
                    { error: physicalLayoutModules.error },
                  )}
                </p>
              </div>
            )}

            {isComboAvailable ? (
              <section className="glass-card p-4 mt-6" aria-label={t("Combos")}>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <h2 className="text-sm font-medium text-[var(--color-text)] flex items-center gap-2">
                    <IconLink
                      size={17}
                      aria-hidden="true"
                      className="text-[var(--color-electric)]"
                    />
                    {t("Combos")}
                  </h2>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      className="btn-ghost p-1"
                      aria-label={t("Combo Global Settings")}
                      onClick={() => setRuntimeView("combo-settings")}
                    >
                      <IconSettings size={18} />
                    </button>
                    <button
                      type="button"
                      className="p-1 rounded text-[var(--color-electric)] hover:bg-[var(--color-border)] disabled:opacity-40"
                      onClick={() => void handleCreateCombo()}
                      disabled={runtimeCombo.isLoading || !keymap.isFullyLoaded}
                      aria-label={t("New combo")}
                      title={t("New combo")}
                    >
                      <IconPlus size={18} />
                    </button>
                  </div>
                </div>
                {runtimeCombo.error && (
                  <p role="alert" className="text-sm text-red-400 mb-2">
                    {t(runtimeCombo.error)}
                  </p>
                )}
                {comboEditor.statusMessage && (
                  <p
                    role="status"
                    className="text-sm text-[var(--color-warning)] mb-2"
                  >
                    {comboEditor.statusMessage}
                  </p>
                )}
                {runtimeCombo.combos.length === 0 ? (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    {t("No runtime combos configured")}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {runtimeCombo.combos.map((combo, position) => {
                      const status = comboEditStatus(
                        combo.source,
                        combo.index,
                        comboEditor.modifiedIndices,
                      );
                      const isUnsaved = status === "unsaved";

                      return (
                        <button
                          key={combo.index}
                          type="button"
                          data-testid={`combo-list-item-${combo.index}`}
                          className={`min-w-0 w-full p-3 rounded-lg border text-left transition-colors ${
                            isUnsaved
                              ? "bg-[var(--color-neon)]/10 border-[var(--color-neon)]/50 hover:border-[var(--color-neon)]"
                              : "bg-[var(--color-surface)] border-[var(--color-border)] hover:border-[var(--color-electric)]/60"
                          } ${combo.enabled ? "" : "opacity-60"}`}
                          onClick={() => openComboEditor(combo)}
                        >
                          <span className="flex items-center gap-1.5 text-sm font-medium truncate">
                            <span
                              className={`flex shrink-0 items-center gap-px ${
                                isUnsaved
                                  ? "text-[var(--color-neon)]"
                                  : "text-[var(--color-electric)]"
                              }`}
                            >
                              <IconLink size={14} aria-hidden="true" />
                              {position + 1}
                            </span>
                            <span
                              className={`truncate ${
                                isUnsaved
                                  ? "text-[var(--color-neon)]"
                                  : "text-[var(--color-text)]"
                              }`}
                            >
                              {combo.name ||
                                t("Combo {{index}}", { index: combo.index })}
                            </span>
                            <StatusDot status={status} />
                          </span>
                          <span className="block text-xs text-[var(--color-text-muted)] truncate">
                            {combo.keyPositions.join(" + ")}
                          </span>
                          <span className="block text-xs text-[var(--color-text-muted)] truncate">
                            {t("Layers")}:{" "}
                            {formatLayerScope(
                              combo.layerMask,
                              t,
                              layersForSelector,
                            )}
                          </span>
                          <span
                            className={`block text-xs truncate ${
                              isUnsaved
                                ? "text-[var(--color-neon)]"
                                : "text-[var(--color-electric)]"
                            }`}
                          >
                            {formatComboBehavior(
                              combo.behavior ??
                                defaultBehaviorBinding(keymap.behaviors),
                              keymap.behaviors,
                              layersForSelector,
                              keyboardLayoutContext.layout,
                              runtimeMacro.macros,
                              t,
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            ) : (
              <UnsupportedFeatureCard
                title={t("Combos")}
                icon={<IconLink size={17} />}
              />
            )}
            {runtimeStatus && (
              <p
                role="status"
                className="mt-4 text-sm text-[var(--color-text-muted)]"
              >
                {runtimeStatus}
              </p>
            )}
            {runtimeMacro.isAvailable ? (
              <RuntimeListCard
                title={t("Macros")}
                icon={<IconCode size={17} />}
                addLabel={t("New macro")}
                settingsLabel={t("Macro Global Settings")}
                busy={runtimeMacro.isLoading || !keymap.isFullyLoaded}
                error={
                  runtimeMacro.error ||
                  macroEditor.encodedSizeError ||
                  macroEditor.stringConversionError
                }
                onAdd={() => {
                  void handleOpenMacroEditor();
                }}
                onSettings={() => setRuntimeView("macro-settings")}
                items={runtimeMacro.macros.map((macro) => ({
                  id: macro.slot,
                  name: macro.name || t("Macro {{slot}}", { slot: macro.slot }),
                  dirty: macro.hasUnsavedChanges,
                  preview: runtimeMacro.macroDetails?.get(macro.slot) ? (
                    <MacroItemPreview
                      macro={runtimeMacro.macroDetails.get(macro.slot)!}
                      keyPressBehaviorId={
                        runtimeMacro.globalSettings?.keyPressBehaviorId
                      }
                      behaviors={keymap.behaviors}
                      context={{
                        layers: layersForSelector,
                        keyboardLayout: keyboardLayoutContext.layout,
                        runtimeMacros: runtimeMacro.macros,
                        shortFormat: true,
                      }}
                    />
                  ) : undefined,
                  onClick: () => {
                    if (!requireUnlocked()) return;
                    macroEditor.selectMacro(macro);
                    setRuntimeView("macro");
                  },
                }))}
              />
            ) : (
              <UnsupportedFeatureCard
                title={t("Macros")}
                icon={<IconCode size={17} />}
              />
            )}
            {runtimeTapDance.isAvailable ? (
              <RuntimeListCard
                title={t("Tapdances")}
                icon={<IconMusic size={17} />}
                addLabel={t("New tapdance")}
                settingsLabel={t("Tapdance Global Settings")}
                busy={runtimeTapDance.busy || !runtimeTapDance.globalSettings}
                error={runtimeTapDance.error}
                addDisabled={
                  !runtimeTapDance.globalSettings ||
                  runtimeTapDance.entries.length >=
                    runtimeTapDance.globalSettings.maxEntries
                }
                onAdd={async () => {
                  if (!requireUnlocked()) return;
                  let number = 1;
                  while (
                    runtimeTapDance.entries.some(
                      (entry) => entry.name === `${t("Tapdance")} ${number}`,
                    )
                  )
                    number++;
                  const slot = await runtimeTapDance.create(
                    `${t("Tapdance")} ${number}`,
                  );
                  if (slot !== null) {
                    setTapDanceSlot(slot);
                    setRuntimeView("tapdance");
                  }
                }}
                onSettings={() => setRuntimeView("tapdance-settings")}
                items={runtimeTapDance.entries.map((entry) => ({
                  id: entry.index,
                  name: entry.name,
                  dirty: entry.hasUnsavedChanges,
                  preview: (
                    <TapDanceItemPreview
                      config={entry.config}
                      behaviors={keymap.behaviors}
                      context={{
                        layers: layersForSelector,
                        keyboardLayout: keyboardLayoutContext.layout,
                        runtimeMacros: runtimeMacro.macros,
                        shortFormat: true,
                      }}
                    />
                  ),
                  onClick: () => {
                    if (!requireUnlocked()) return;
                    setTapDanceSlot(entry.index);
                    setRuntimeView("tapdance");
                  },
                }))}
              />
            ) : (
              <UnsupportedFeatureCard
                title={t("Tapdances")}
                icon={<IconMusic size={17} />}
              />
            )}
          </>
        )}
        {/* Info */}
        <div className="mt-8 p-4 rounded-lg bg-[var(--color-border)] border border-[var(--color-border-hover)]">
          <p className="text-xs text-[var(--color-text-muted)]">
            {connection.isConnected
              ? t(
                  "Click on a key to modify its binding. Modified keys are highlighted in green and show the original binding on hover. Use the Discard button to drop unsaved changes, or Reset to restore the default keymap.",
                )
              : t(
                  "Connect your keyboard to edit keymaps. Click on a key to modify its binding.",
                )}
          </p>
        </div>
      </div>

      {(runtimeView !== null || showComboEditor) && isTabActive && (
        <RuntimeEditors
          key={showComboEditor ? "combo" : runtimeView}
          view={showComboEditor ? "combo" : runtimeView!}
          onBusyChange={setRuntimeActionBusy}
          onClose={() => {
            if (runtimeView === "macro")
              void macroEditor
                .flushPendingWrites()
                .then(() => runtimeMacro.loadMacros());
            closeRuntimeEditor();
            setShowComboEditor(false);
          }}
          macro={macroEditor}
          combo={comboEditor}
          runtimeMacro={runtimeMacro}
          runtimeCombo={runtimeCombo}
          runtimeTapDance={runtimeTapDance}
          tapDanceSlot={tapDanceSlot}
          keymap={keymap}
          layers={layersForSelector}
          keyboardLayout={keyboardLayoutContext.layout}
        />
      )}
      {/* Rename Layer Dialog */}
      <Dialog.Root
        open={showRenameDialog}
        onOpenChange={(open) => {
          if (!open && !renamingRef.current) setShowRenameDialog(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[10000]" />
          <Dialog.Content
            className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[90vw] max-w-sm bg-[var(--color-surface)] rounded-xl border border-[var(--color-border)] shadow-2xl z-[10000] p-6"
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              renameInputRef.current?.focus();
              renameInputRef.current?.select();
            }}
          >
            <Dialog.Title className="text-base font-medium text-[var(--color-text)] mb-4">
              {t("Rename Layer")}
            </Dialog.Title>
            <input
              ref={renameInputRef}
              type="text"
              value={renameValue}
              disabled={isRenaming}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleRenameConfirm();
                }
              }}
              maxLength={keymap.maxLayerNameLength || undefined}
              className="w-full px-3 py-2 rounded-lg bg-[var(--color-surface-elevated)] border border-[var(--color-border)] text-sm text-[var(--color-text)] focus:outline-none focus:border-[var(--color-electric)] mb-4"
              placeholder={t("Layer name")}
            />
            {renameError && (
              <p role="alert" className="text-sm text-red-400 mb-4">
                {t("Failed to rename layer. Please try again.")}
              </p>
            )}
            <div className="flex gap-3">
              <button
                className="flex-1 btn-ghost border border-[var(--color-border)]"
                onClick={() => setShowRenameDialog(false)}
                disabled={isRenaming}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="flex-1 btn-electric flex items-center justify-center gap-2"
                onClick={() => void handleRenameConfirm()}
                disabled={isRenaming || !renameValue}
              >
                {isRenaming && (
                  <IconLoader2 size={16} className="animate-spin" />
                )}
                {t("Rename")}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Reset-to-Default Confirmation Dialog */}
      <Dialog.Root
        open={showResetDialog}
        onOpenChange={(open) => {
          if (!open && !isResetting) setShowResetDialog(false);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50" />
          <Dialog.Content className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[90vw] max-w-md bg-[var(--color-surface)] rounded-xl border border-[var(--color-border)] shadow-2xl z-50 p-6">
            <Dialog.Title className="text-base font-medium text-[var(--color-text)] mb-2 flex items-center gap-2">
              <IconAlertTriangle
                size={18}
                className="text-[var(--color-warning)]"
              />
              {t("Reset to default keymap?")}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-[var(--color-text-muted)] mb-5">
              {t(
                "This writes the selected defaults to your keyboard flash immediately. This cannot be undone.",
              )}
            </Dialog.Description>
            <ul className="mb-5 list-disc space-y-1 pl-5 text-sm text-[var(--color-text-muted)]">
              <li>
                {t(
                  "All saved key bindings are reset to the keyboard's built-in default keymap.",
                )}
              </li>
              {isComboAvailable && (
                <li>
                  {t(
                    "All saved runtime combos are reset to their firmware defaults.",
                  )}
                </li>
              )}
            </ul>
            <div className="flex gap-3">
              <button
                className="flex-1 btn-ghost border border-[var(--color-border)]"
                onClick={() => setShowResetDialog(false)}
                disabled={isResetting}
              >
                {t("Cancel")}
              </button>
              <ResponsiveButton
                label={t("Reset to default")}
                className="flex-1 btn-electric flex items-center justify-center gap-2"
                onClick={() => void handleResetToDefault()}
                disabled={isResetting}
              >
                {isResetting && (
                  <IconLoader2 size={16} className="animate-spin" />
                )}
              </ResponsiveButton>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Restore-a-version diff modal (opened from the reset dropdown) */}
      <VersionDiffModal
        {...versionHistory.diffModalProps}
        labeler={versionHistory.labeler}
      />

      <KeycodeSelector
        open={showComboBindingSelector && isTabActive}
        presentation={selectorMode}
        modalLayer="nested"
        floatingPosition={sharedFloatingPosition}
        onFloatingPositionChange={setSharedFloatingPosition}
        onClose={() => setShowComboBindingSelector(false)}
        onSelect={(binding) => {
          comboEditor.applyDraftChange(
            { ...comboEditor.draft, behavior: binding },
            true,
          );
          setShowComboBindingSelector(false);
        }}
        targetLabel={`${t("Combo Editor")} · ${comboEditor.draft.name || comboEditor.draft.index}`}
        currentBinding={comboEditor.draft.behavior}
        behaviors={keymap.behaviors}
        layers={layersForSelector}
        keyboardLayout={keyboardLayoutContext.layout}
        runtimeMacros={runtimeMacro.macros}
        toolbar={
          <div className="flex items-center gap-1">
            <EditorTooltip content={t("Open Combo Editor")}>
              <button
                type="button"
                className="p-1 rounded hover:bg-[var(--color-border)]"
                aria-label={t("Open Combo Editor")}
                onClick={returnToComboEditor}
              >
                <IconLink size={16} />
              </button>
            </EditorTooltip>
            {modeSwitch}
          </div>
        }
      />

      {hallActive && hall.available && calibration === hallLayout && (
        <HallCalibration
          layout={hallLayout}
          close={() => setCalibration(null)}
          binding={(position) =>
            formatBehaviorBinding(
              currentLayer?.bindings[position],
              keymap.behaviors.get(
                currentLayer?.bindings[position]?.behaviorId ?? -1,
              ) ?? null,
              {
                layers: layersForSelector,
                keyboardLayout: keyboardLayoutContext.layout,
                runtimeMacros: runtimeMacro.macros,
              },
            )
          }
        />
      )}
      {hallValue && hallTarget?.session === hall.session && (
        <HallEditor
          id={hallKey?.id ?? 0}
          initial={hallValue}
          label={hallLabel}
          controls={hall}
          apply={hall.apply}
          close={() => setHallTarget(null)}
          behaviors={keymap.behaviors}
          layers={layersForSelector}
          keyboardLayout={keyboardLayoutContext.layout}
          runtimeMacros={runtimeMacro.macros}
        />
      )}
      {/* Keycode Selector Dialog */}
      <KeycodeSelector
        open={showKeycodeSelector && isTabActive && connection.isConnected}
        presentation={selectorMode}
        floatingPosition={sharedFloatingPosition}
        onFloatingPositionChange={setSharedFloatingPosition}
        selectionKey={`${currentLayer?.id}:${selectedKeyPosition}:${currentBinding?.behaviorId}:${currentBinding?.param1}:${currentBinding?.param2}`}
        targetLabel={selectorTargetLabel}
        busy={isApplyingBinding}
        error={keymap.error}
        toolbar={
          <>
            {selectedKeyPosition !== null &&
              hall.current?.keys.has(selectedKeyPosition) && (
                <button
                  type="button"
                  className="p-1 text-[var(--color-electric)]"
                  title={t("Magnetic switches")}
                  aria-label={t("Magnetic switches")}
                  onClick={() => editHall(selectedKeyPosition)}
                >
                  <IconSettings size={16} />
                </button>
              )}
            {selectorMode === "floating" &&
            selectedKeyPosition !== null &&
            currentLayer ? (
              <div className="flex shrink-0 items-center gap-1">
                <div className="flex gap-1 shrink-0">
                  <EditorTooltip
                    content={t("Automatically select the next key")}
                  >
                    <button
                      type="button"
                      aria-label={t("Auto advance")}
                      aria-pressed={autoAdvance}
                      disabled={isApplyingBinding}
                      onClick={() => setAutoAdvance(!autoAdvance)}
                      className={`inline-flex items-center gap-1.5 p-1 sm:px-2 rounded disabled:opacity-40 ${autoAdvance ? "bg-[var(--color-electric)]/15 text-[var(--color-electric)]" : "text-[var(--color-text-muted)] hover:bg-[var(--color-border)]"}`}
                    >
                      <IconPlayerTrackNext size={16} />
                      <span className="hidden whitespace-nowrap text-xs sm:inline">
                        {t("Auto advance")}
                      </span>
                    </button>
                  </EditorTooltip>
                  <EditorTooltip content={t("Edit the previous key")}>
                    <button
                      type="button"
                      className="p-1 rounded hover:bg-[var(--color-border)] disabled:opacity-40"
                      aria-label={t("Previous key")}
                      disabled={isApplyingBinding || selectedKeyPosition === 0}
                      onClick={() => handleKeyClick(selectedKeyPosition - 1)}
                    >
                      <IconChevronLeft size={16} />
                    </button>
                  </EditorTooltip>
                  <EditorTooltip content={t("Edit the next key")}>
                    <button
                      type="button"
                      className="p-1 rounded hover:bg-[var(--color-border)] disabled:opacity-40"
                      aria-label={t("Next key")}
                      disabled={
                        isApplyingBinding ||
                        selectedKeyPosition + 1 >=
                          Math.min(
                            currentLayer.bindings.length,
                            currentLayout?.keys.length ?? 0,
                          )
                      }
                      onClick={() => handleKeyClick(selectedKeyPosition + 1)}
                    >
                      <IconChevronRight size={16} />
                    </button>
                  </EditorTooltip>
                  <EditorTooltip
                    content={t(
                      "Edit in a dialog that covers the keyboard preview",
                    )}
                  >
                    <button
                      type="button"
                      className="p-1 rounded hover:bg-[var(--color-border)] disabled:opacity-40"
                      aria-label={t("Dialog mode")}
                      onClick={() => {
                        selectionRevision.current += 1;
                        setSelectorMode("modal");
                      }}
                    >
                      <IconArrowsMaximize size={16} />
                    </button>
                  </EditorTooltip>
                </div>
              </div>
            ) : (
              <EditorTooltip
                content={t(
                  mobile
                    ? "Edit in a bottom sheet below the keyboard preview"
                    : "Edit beside the keyboard preview while keeping it visible",
                )}
              >
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 p-1 sm:px-2 rounded hover:bg-[var(--color-border)]"
                  aria-label={t(mobile ? "Sheet mode" : "Floating mode")}
                  onClick={() => {
                    selectionRevision.current += 1;
                    setSelectorMode("floating");
                  }}
                >
                  <IconAppWindow size={16} />
                  <span className="hidden whitespace-nowrap text-xs sm:inline">
                    {t("Floating mode")}
                  </span>
                </button>
              </EditorTooltip>
            )}
          </>
        }
        onClose={closeSelector}
        onSelect={handleBindingSelect}
        currentBinding={currentBinding}
        behaviors={keymap.behaviors}
        layers={layersForSelector}
        keyboardLayout={keyboardLayoutContext.layout}
        runtimeMacros={runtimeMacro.macros}
        keymap={keymap.isFullyLoaded ? keymap.keymap : null}
        onOpenMacroEditor={handleOpenMacroEditor}
      />
    </div>,
  );
}
