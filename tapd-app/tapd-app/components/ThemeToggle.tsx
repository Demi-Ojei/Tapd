/**
 * TAPD — Light / dark switch (sun and moon pill)
 */
import React from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { useTheme } from "../lib/theme";
import { Icon } from "./Icon";

export function ThemeToggle() {
  const { mode, colors, setMode } = useTheme();
  const dark = mode === "dark";

  return (
    <View style={[styles.pill, { borderColor: colors.ctrlBorder, backgroundColor: colors.ctrl }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Light mode"
        accessibilityState={{ selected: !dark }}
        onPress={() => setMode("light")}
        style={[styles.btn, !dark && { backgroundColor: colors.activeBg }]}
      >
        <Icon name="sun" size={20} color={!dark ? colors.activeFg : colors.muted} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dark mode"
        accessibilityState={{ selected: dark }}
        onPress={() => setMode("dark")}
        style={[styles.btn, dark && { backgroundColor: colors.activeBg }]}
      >
        <Icon name="moon" size={20} color={dark ? colors.activeFg : colors.muted} cut={dark ? colors.activeBg : colors.ctrl} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: "row", padding: 2, borderRadius: 24, borderWidth: 1 },
  btn: { width: 44, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
});
