export const languages = ["en", "ja", "zh"] as const;
export type Language = (typeof languages)[number];
