/**
 * TAPD — Circular animated unlock button (Ivory Concierge design)
 * idle: pulsing ring | checking: spinning ring | tap: NFC waves
 * granted: green + checkmark | denied/error: red + shake
 */
import React, { useEffect, useRef } from "react";
import { View, Text, Pressable, StyleSheet, Animated, Easing } from "react-native";
import { useTheme } from "../lib/theme";
import { Icon } from "./Icon";
import type { UnlockStatus } from "../lib/useUnlockDoor";

const WRAP = 196;
const BTN = 156;

const LABELS: Record<UnlockStatus, string> = {
  idle: "Unlock room",
  checking: "Verifying",
  tap: "Hold near door",
  granted: "Unlocked",
  denied: "Try again",
  error: "Try again",
};

interface Props {
  status: UnlockStatus;
  message: string;
  onPress: () => void;
}

export function UnlockCircle({ status, message, onPress }: Props) {
  const { colors } = useTheme();
  const pulse = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  const shake = useRef(new Animated.Value(0)).current;

  const granted = status === "granted";
  const failed = status === "denied" || status === "error";

  // Pulsing ring (everything except granted)
  useEffect(() => {
    if (granted) {
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [granted, pulse]);

  // Spinner while verifying
  useEffect(() => {
    if (status !== "checking") return;
    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [status, spin]);

  // Pop when unlocked
  useEffect(() => {
    if (!granted) return;
    Animated.sequence([
      Animated.timing(pop, { toValue: 1.1, duration: 180, useNativeDriver: true }),
      Animated.spring(pop, { toValue: 1, friction: 4, useNativeDriver: true }),
    ]).start();
  }, [granted, pop]);

  // Shake on failure
  useEffect(() => {
    if (!failed) return;
    Animated.sequence([
      Animated.timing(shake, { toValue: 10, duration: 60, useNativeDriver: true }),
      Animated.timing(shake, { toValue: -10, duration: 60, useNativeDriver: true }),
      Animated.timing(shake, { toValue: 8, duration: 60, useNativeDriver: true }),
      Animated.timing(shake, { toValue: 0, duration: 60, useNativeDriver: true }),
    ]).start();
  }, [failed, shake]);

  const ringColor = granted ? colors.ok : failed ? colors.danger : colors.ring;
  const fill = granted ? colors.okFill : colors.circle;
  const iconColor = granted ? "#FFFFFF" : "#F6F1E7";
  const hint =
    message ||
    (status === "idle" ? "Tap, then hold your phone near the reader" : "");

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.1] });
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0.12] });

  return (
    <View style={styles.outer}>
      <View style={styles.wrap}>
        {!granted && (
          <Animated.View
            style={[styles.ring, { borderColor: ringColor, opacity, transform: [{ scale }, { translateX: shake }] }]}
          />
        )}
        {granted && <View style={[styles.ring, { borderColor: ringColor }]} />}
        {status === "checking" && (
          <Animated.View
            style={[styles.spinner, { borderTopColor: ringColor, transform: [{ rotate }] }]}
          />
        )}
        <Animated.View style={{ transform: [{ scale: pop }, { translateX: shake }] }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Unlock room"
            onPress={onPress}
            disabled={status === "checking" || status === "tap"}
            style={({ pressed }) => [
              styles.button,
              { backgroundColor: fill, borderColor: ringColor, shadowColor: colors.shadow, opacity: pressed ? 0.88 : 1 },
            ]}
          >
            {status === "tap" ? (
              <Icon name="nfc" size={56} color={iconColor} />
            ) : granted ? (
              <Icon name="check" size={60} color={iconColor} />
            ) : (
              <Icon name="lock" size={54} color={iconColor} />
            )}
          </Pressable>
        </Animated.View>
      </View>

      <Text accessibilityLiveRegion="polite" style={[styles.label, { color: granted ? colors.ok : failed ? colors.danger : colors.accent }]}>
        {LABELS[status]}
      </Text>
      {hint ? <Text style={[styles.hint, { color: failed ? colors.danger : colors.muted }]}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { alignItems: "center", marginTop: 14 },
  wrap: { width: WRAP, height: WRAP, alignItems: "center", justifyContent: "center" },
  ring: { position: "absolute", width: WRAP, height: WRAP, borderRadius: WRAP / 2, borderWidth: 1 },
  spinner: {
    position: "absolute", width: WRAP - 20, height: WRAP - 20, borderRadius: (WRAP - 20) / 2,
    borderWidth: 2, borderColor: "transparent",
  },
  button: {
    width: BTN, height: BTN, borderRadius: BTN / 2, borderWidth: 1.5, alignItems: "center", justifyContent: "center",
    shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.28, shadowRadius: 16, elevation: 10,
  },
  label: { marginTop: 6, fontSize: 13, letterSpacing: 3, textTransform: "uppercase", fontWeight: "500" },
  hint: { marginTop: 4, fontSize: 13, textAlign: "center" },
});
