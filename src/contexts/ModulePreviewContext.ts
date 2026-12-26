import { createContext } from "react";

export interface EncoderPreview {
  name: string;
  label: string;
  ccw: string;
  cw: string;
  edit: (direction: "clockwise" | "counterClockwise") => void;
}

export type ProcessorTarget = { id: number; name: string };

export const ModulePreviewContext = createContext<{
  encoder: (index: number) => EncoderPreview | undefined;
  loadingSensors?: boolean;
  openProcessor?: (target: ProcessorTarget) => void;
}>({ encoder: () => undefined });
