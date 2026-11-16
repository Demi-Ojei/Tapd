import React, { useMemo, useState } from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, serifFont, type Palette } from "../lib/theme";
import { Icon } from "../components/Icon";

const STEPS = [
  { number: "1", title: "You book a room", body: "The moment your reservation is confirmed, Tapd is notified automatically. Nothing extra for you to do." },
  { number: "2", title: "Your key arrives", body: "A digital room key appears right here in the app, tied to your reservation. No separate download, no setup." },
  { number: "3", title: "Tap and you're in", body: "Hold your phone near the door reader. Tapd checks your key in under a second and the lock opens." },
  { number: "4", title: "It ends automatically", body: "When you check out, your key stops working on its own. Nothing to return, nothing to remember." },
];

export default function HowItWorksScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [active, setActive] = useState(0);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const step = STEPS[active];

  return (
    <View style={s.screen}>
      <View style={[s.header, { paddingTop: Math.max(insets.top, 16) + 8 }]}>
        <Pressable onPress={goBack} hitSlop={12} style={s.backBtn} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="chevronLeft" size={26} color={colors.accent} />
        </Pressable>
        <Text style={s.headerTitle}>How Tapd works</Text>
        <View style={{ width: 44 }} />
      </View>

      <View style={s.content}>
        <View style={s.dots}>
          {STEPS.map((_, i) => (
            <View key={i} style={[s.dot, i === active && s.dotActive]} />
          ))}
        </View>

        <View style={s.badge}>
          {active === 0 && <Icon name="share" size={44} color={colors.cardGold} />}
          {active === 1 && <Icon name="lock" size={44} color={colors.cardGold} />}
          {active === 2 && <Icon name="nfc" size={48} color={colors.cardGold} />}
          {active === 3 && <Icon name="check" size={48} color={colors.cardGold} />}
        </View>

        <Text style={s.stepNumber}>Step {step.number}</Text>
        <Text style={s.stepTitle}>{step.title}</Text>
        <Text style={s.stepBody}>{step.body}</Text>
      </View>

      <View style={s.footer}>
        <Pressable
          onPress={() => setActive((i) => Math.max(0, i - 1))}
          disabled={active === 0}
          style={[s.navBtn, active === 0 && { opacity: 0.3 }]}
        >
          <Text style={s.navText}>Back</Text>
        </Pressable>
        <Pressable
          onPress={() => (active < STEPS.length - 1 ? setActive((i) => i + 1) : goBack())}
          style={s.primaryBtn}
        >
          <Text style={s.primaryText}>{active < STEPS.length - 1 ? "Next" : "Got it"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingBottom: 8 },
    backBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    headerTitle: { color: c.fg, fontSize: 16, fontWeight: "500" },
    content: { flex: 1, paddingHorizontal: 32, alignItems: "center", justifyContent: "center" },
    dots: { flexDirection: "row", gap: 8, marginBottom: 36 },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.ctrlBorder },
    dotActive: { backgroundColor: c.accent, width: 24 },
    badge: {
      width: 120, height: 120, borderRadius: 60, backgroundColor: c.card, borderWidth: 1, borderColor: c.cardBorder,
      alignItems: "center", justifyContent: "center", marginBottom: 28,
    },
    stepNumber: { color: c.accent, fontSize: 11, letterSpacing: 2, textTransform: "uppercase", marginBottom: 8 },
    stepTitle: { color: c.fg, fontSize: 28, fontFamily: serifFont, marginBottom: 12, textAlign: "center" },
    stepBody: { color: c.muted, fontSize: 15, lineHeight: 22, textAlign: "center" },
    footer: { flexDirection: "row", gap: 12, paddingHorizontal: 24, paddingBottom: 32 },
    navBtn: { flex: 1, height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: c.fg, alignItems: "center", justifyContent: "center" },
    navText: { color: c.fg, fontSize: 15, fontWeight: "500" },
    primaryBtn: { flex: 1, height: 52, borderRadius: 26, backgroundColor: c.primaryBg, alignItems: "center", justifyContent: "center" },
    primaryText: { color: c.primaryFg, fontSize: 15, fontWeight: "600" },
  });
