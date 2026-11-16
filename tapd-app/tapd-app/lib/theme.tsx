/**
 * TAPD — Light / dark theme (Ivory Concierge design)
 * Wrap the app in <ThemeProvider>; read colors with useTheme().
 * The chosen mode is saved on the device.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import { getItem, setItem } from "./storage";

export type ThemeMode = "light" | "dark";

export interface Palette {
  bg: string; fg: string; muted: string; accent: string;
  card: string; cardBorder: string; cardText: string; cardMuted: string; cardGold: string;
  circle: string; ring: string; ok: string; okFill: string; danger: string;
  ctrl: string; ctrlBorder: string; activeBg: string; activeFg: string;
  shadow: string; panel: string; panelBorder: string;
  inputBg: string; inputBorder: string; placeholder: string;
  primaryBg: string; primaryFg: string;
}

export const palettes: Record<ThemeMode, Palette> = {
  light: {
    bg: "#F6F1E7", fg: "#1A1F2B", muted: "#5B5F6A", accent: "#8A6A2E",
    card: "#14213D", cardBorder: "#14213D", cardText: "#F6F1E7", cardMuted: "#AAB2C5", cardGold: "#D9B877",
    circle: "#1A1F2B", ring: "#8A6A2E", ok: "#2F7D4F", okFill: "#2F7D4F", danger: "#B3413A",
    ctrl: "#EFE8D8", ctrlBorder: "#D9CFBA", activeBg: "#1A1F2B", activeFg: "#F6F1E7",
    shadow: "#14213D", panel: "#FBF8F1", panelBorder: "#E3DAC6",
    inputBg: "#FBF8F1", inputBorder: "#D9CFBA", placeholder: "#8B8E96",
    primaryBg: "#1A1F2B", primaryFg: "#F6F1E7",
  },
  dark: {
    bg: "#0B1020", fg: "#F1ECE1", muted: "#A5ADBE", accent: "#D9B877",
    card: "#1B2B4D", cardBorder: "#2B3E66", cardText: "#F6F1E7", cardMuted: "#AAB2C5", cardGold: "#D9B877",
    circle: "#182036", ring: "#D9B877", ok: "#6FBF8E", okFill: "#2F7D4F", danger: "#E58B84",
    ctrl: "#182036", ctrlBorder: "#2B3552", activeBg: "#D9B877", activeFg: "#0B1020",
    shadow: "#000000", panel: "#121A30", panelBorder: "#2B3552",
    inputBg: "#121A30", inputBorder: "#2B3552", placeholder: "#6F788C",
    primaryBg: "#D9B877", primaryFg: "#0B1020",
  },
};

export const serifFont = Platform.select({ ios: "Georgia", android: "serif", default: "Georgia, serif" }) as string;

interface ThemeCtx {
  mode: ThemeMode;
  colors: Palette;
  setMode: (m: ThemeMode) => void;
}

const Ctx = createContext<ThemeCtx>({ mode: "light", colors: palettes.light, setMode: () => {} });
const KEY = "tapd_theme";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("light");

  useEffect(() => {
    getItem(KEY).then((v) => {
      if (v === "light" || v === "dark") setModeState(v);
    });
  }, []);

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    setItem(KEY, m);
  }, []);

  const value = useMemo(() => ({ mode, colors: palettes[mode], setMode }), [mode, setMode]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  return useContext(Ctx);
}
