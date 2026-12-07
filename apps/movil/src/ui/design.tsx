import { BRAND_COLORS, BRAND_SPACING } from "@domigoo/brand";
import * as SecureStore from "expo-secure-store";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  StyleSheet,
  Text as NativeText,
  TextInput as NativeTextInput,
  type TextInputProps,
  type TextProps,
  type TextStyle,
  useColorScheme,
} from "react-native";
import { darkPalette, lightPalette, type DesignPalette } from "./layout";

type Design = { palette: DesignPalette; dark: boolean; toggle: () => void };
const defaultDesign: Design = { palette: lightPalette, dark: false, toggle: () => {} };
const Context = createContext<Design>(defaultDesign);
const THEME_KEY = "domigoo_ui_dark_v1";
const nativeFont = {
  regular: "DomigooInter",
  medium: "DomigooInterMedium",
  semibold: "DomigooInterSemibold",
  bold: "DomigooInterBold",
};

export function DesignProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [choice, setChoice] = useState<boolean | null>(null);
  const dark = choice ?? system === "dark";
  useEffect(() => {
    let mounted = true;
    void SecureStore.getItemAsync(THEME_KEY)
      .then((value) => {
        if (mounted && (value === "dark" || value === "light")) {
          setChoice((current) => current ?? value === "dark");
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);
  const value = useMemo<Design>(
    () => ({
      dark,
      palette: dark ? darkPalette : lightPalette,
      toggle: () => {
        setChoice(!dark);
        void SecureStore.setItemAsync(THEME_KEY, dark ? "light" : "dark").catch(() => undefined);
      },
    }),
    [dark],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useDesign(): Design {
  return useContext(Context);
}

export function Text({ style, ...props }: TextProps) {
  const { palette } = useDesign();
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  const weight = flat?.fontWeight;
  const family =
    flat?.fontFamily ??
    (weight === "700" || weight === "800" || weight === "900" || weight === "bold"
      ? nativeFont.bold
      : weight === "600"
        ? nativeFont.semibold
        : weight === "500"
          ? nativeFont.medium
          : nativeFont.regular);
  return (
    <NativeText
      {...props}
      style={[{ color: palette.text }, style, { fontFamily: family, fontWeight: "normal" }]}
    />
  );
}

export function TextInput({ style, placeholderTextColor, ...props }: TextInputProps) {
  const { palette } = useDesign();
  return (
    <NativeTextInput
      {...props}
      placeholderTextColor={placeholderTextColor ?? palette.muted}
      selectionColor={BRAND_COLORS.turquoise}
      style={[
        { color: palette.text, fontFamily: nativeFont.regular, paddingVertical: BRAND_SPACING.sm },
        style,
      ]}
    />
  );
}
