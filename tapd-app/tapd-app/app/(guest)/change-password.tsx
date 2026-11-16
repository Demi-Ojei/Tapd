/**
 * TAPD — Change password
 */
import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, serifFont, type Palette } from "../../lib/theme";
import { Icon } from "../../components/Icon";
import { Field, PasswordRules } from "../../components/Field";
import { checkPassword } from "../../lib/authRules";
import { changePassword, getSession } from "../../lib/auth";

export default function ChangePasswordScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors), [colors]);

  const [email, setEmail] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getSession().then((sess) => {
      if (!sess) router.replace("/(auth)/account");
      else setEmail(sess.email);
    });
  }, []);

  const rules = checkPassword(next);
  const canSubmit = current.length > 0 && rules.valid && confirm === next && !busy;

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(guest)/profile");
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setError("");
    setBusy(true);
    const result = await changePassword(email, current, next);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDone(true);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={s.screen}>
        <ScrollView
          contentContainerStyle={[s.scroll, { paddingTop: Math.max(insets.top, 16) + 4 }]}
          keyboardShouldPersistTaps="handled"
        >
          <Pressable onPress={goBack} style={s.backRow} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
            <Icon name="chevronLeft" size={24} color={colors.accent} />
            <Text style={s.backText}>Back</Text>
          </Pressable>

          <Text style={s.title}>Change password</Text>

          {done ? (
            <View style={s.doneBox}>
              <Text style={s.doneTitle}>Password updated</Text>
              <Text style={s.doneBody}>Use your new password the next time you sign in.</Text>
              <Pressable style={s.primaryBtn} onPress={goBack}>
                <Text style={s.primaryText}>Done</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <Field label="Current password" value={current} onChangeText={setCurrent} secure maxLength={128} />
              <Field label="New password" value={next} onChangeText={setNext} placeholder="8+ characters with a special character" secure maxLength={128} />
              <PasswordRules password={next} />
              <Field label="Confirm new password" value={confirm} onChangeText={setConfirm} secure maxLength={128} onSubmitEditing={handleSubmit} />
              {confirm.length > 0 && confirm !== next && <Text style={s.mismatch}>Passwords don't match yet</Text>}
              {error ? <Text style={s.error}>{error}</Text> : null}
              <Pressable style={[s.primaryBtn, !canSubmit && { opacity: 0.4 }]} onPress={handleSubmit} disabled={!canSubmit}>
                {busy ? <ActivityIndicator color={colors.primaryFg} /> : <Text style={s.primaryText}>Update password</Text>}
              </Pressable>
            </>
          )}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    scroll: { paddingHorizontal: 24, paddingBottom: 40 },
    backRow: { flexDirection: "row", alignItems: "center", minHeight: 44, alignSelf: "flex-start" },
    backText: { color: c.accent, fontSize: 14, marginLeft: 2 },
    title: { color: c.fg, fontSize: 34, fontFamily: serifFont, lineHeight: 40, marginTop: 4 },
    mismatch: { color: c.danger, fontSize: 12, marginTop: 6 },
    error: { color: c.danger, fontSize: 13, marginTop: 14, lineHeight: 19 },
    primaryBtn: { backgroundColor: c.primaryBg, borderRadius: 28, height: 56, alignItems: "center", justifyContent: "center", marginTop: 22 },
    primaryText: { color: c.primaryFg, fontSize: 16, fontWeight: "600" },
    doneBox: { marginTop: 24 },
    doneTitle: { color: c.ok, fontSize: 18, fontWeight: "500" },
    doneBody: { color: c.muted, fontSize: 14, marginTop: 6, lineHeight: 20 },
  });
