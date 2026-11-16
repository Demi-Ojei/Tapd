/**
 * TAPD — Create account / Sign in (guests)
 * Create account is step 1 of 2: details here, then age + ID check on the next screen.
 */
import React, { useMemo, useState } from "react";
import {
  View, Text, StyleSheet, Pressable, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator,
} from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, serifFont, type Palette } from "../../lib/theme";
import { checkPassword, normalizeUsername, validateEmail, validateUsername } from "../../lib/authRules";
import { emailInUse, isHandleTaken, signIn } from "../../lib/auth";
import { setPending } from "../../lib/pendingSignup";
import { ThemeToggle } from "../../components/ThemeToggle";
import { Field, PasswordRules } from "../../components/Field";

type Mode = "signup" | "signin";

export default function AccountScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors), [colors]);

  const [mode, setMode] = useState<Mode>("signup");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isSignup = mode === "signup";
  const rules = useMemo(() => checkPassword(password), [password]);
  const usernameError = username.length > 0 ? validateUsername(username) : null;

  const canSubmit = isSignup
    ? name.trim().length >= 2 && validateUsername(username) === null && validateEmail(email) && rules.valid && confirm === password && !busy
    : email.trim().length > 0 && password.length > 0 && !busy;

  const switchMode = (next: Mode) => {
    setMode(next);
    setError("");
    setConfirm("");
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setError("");

    if (!validateEmail(email)) {
      setError("Enter a valid email address.");
      return;
    }

    if (!isSignup) {
      setBusy(true);
      const result = await signIn(email, password);
      setBusy(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.replace("/(guest)/");
      return;
    }

    const uErr = validateUsername(username);
    if (uErr) {
      setError(uErr);
      return;
    }
    if (!rules.valid) {
      setError("Password needs at least 8 characters and one special character.");
      return;
    }
    if (confirm !== password) {
      setError("Passwords don't match.");
      return;
    }
    setBusy(true);
    if (await isHandleTaken(username)) {
      setBusy(false);
      setError("That @username is taken. Try another.");
      return;
    }
    if (await emailInUse(email)) {
      setBusy(false);
      setError("An account with this email already exists. Try signing in.");
      return;
    }
    setPending({ name, username: normalizeUsername(username), email, password });
    setBusy(false);
    router.push("/(auth)/verify");
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={s.screen}>
        <ScrollView
          contentContainerStyle={[s.scroll, { paddingTop: Math.max(insets.top, 16) + 8 }]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.headerRow}>
            <View>
              <Text style={s.wordmark}>Tapd</Text>
              <Text style={s.tagline}>Access made easy</Text>
            </View>
            <View style={s.rightCluster}>
              <ThemeToggle />
              <Pressable onPress={() => router.push("/how-it-works")} style={s.linkBtn} accessibilityRole="link">
                <Text style={s.link}>How it works</Text>
              </Pressable>
            </View>
          </View>

          <Text style={s.title}>{isSignup ? "Create your account" : "Welcome back"}</Text>
          <Text style={s.subtitle}>
            {isSignup
              ? "Step 1 of 2. Next we'll check your age so keys can be shared safely."
              : "Sign in to see your room key."}
          </Text>

          <View style={s.segment}>
            <Pressable style={[s.segBtn, isSignup && s.segBtnActive]} onPress={() => switchMode("signup")}>
              <Text style={[s.segText, isSignup && s.segTextActive]}>Create account</Text>
            </Pressable>
            <Pressable style={[s.segBtn, !isSignup && s.segBtnActive]} onPress={() => switchMode("signin")}>
              <Text style={[s.segText, !isSignup && s.segTextActive]}>Sign in</Text>
            </Pressable>
          </View>

          {isSignup && (
            <Field label="Full name" value={name} onChangeText={setName} placeholder="Jane Smith" autoCapitalize="words" maxLength={60} />
          )}
          {isSignup && (
            <>
              <Field label="Username" value={username} onChangeText={setUsername} placeholder="@jane_smith" maxLength={21} />
              <Text style={[s.helper, usernameError ? { color: colors.danger } : null]}>
                {usernameError ?? "People find you by @username when they want to share a key."}
              </Text>
            </>
          )}
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            maxLength={120}
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            placeholder={isSignup ? "8+ characters with a special character" : "Your password"}
            secure
            maxLength={128}
            onSubmitEditing={isSignup ? undefined : handleSubmit}
          />
          {isSignup && <PasswordRules password={password} />}
          {isSignup && (
            <>
              <Field
                label="Confirm password"
                value={confirm}
                onChangeText={setConfirm}
                placeholder="Re-enter your password"
                secure
                maxLength={128}
                onSubmitEditing={handleSubmit}
              />
              {confirm.length > 0 && confirm !== password && <Text style={s.mismatch}>Passwords don't match yet</Text>}
            </>
          )}

          {error ? <Text style={s.error}>{error}</Text> : null}

          <Pressable style={[s.primaryBtn, !canSubmit && { opacity: 0.4 }]} onPress={handleSubmit} disabled={!canSubmit}>
            {busy ? (
              <ActivityIndicator color={colors.primaryFg} />
            ) : (
              <Text style={s.primaryText}>{isSignup ? "Continue" : "Sign in"}</Text>
            )}
          </Pressable>

          <Text style={s.staffHint}>Hotel staff manage keys on the Tapd website.</Text>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    scroll: { paddingHorizontal: 24, paddingBottom: 56 },
    headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    wordmark: { color: c.fg, fontSize: 30, fontFamily: serifFont, lineHeight: 34 },
    tagline: { color: c.accent, fontSize: 9, letterSpacing: 2, textTransform: "uppercase", marginTop: 2 },
    rightCluster: { alignItems: "flex-end", gap: 2 },
    linkBtn: { minHeight: 44, justifyContent: "center" },
    link: { color: c.accent, fontSize: 13, textDecorationLine: "underline" },
    title: { color: c.fg, fontSize: 32, fontFamily: serifFont, marginTop: 8, lineHeight: 38 },
    subtitle: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 6, marginBottom: 20 },
    segment: {
      flexDirection: "row", backgroundColor: c.ctrl, borderWidth: 1, borderColor: c.ctrlBorder,
      borderRadius: 14, padding: 4,
    },
    segBtn: { flex: 1, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center" },
    segBtnActive: { backgroundColor: c.activeBg },
    segText: { color: c.muted, fontSize: 13, fontWeight: "500" },
    segTextActive: { color: c.activeFg },
    helper: { color: c.muted, fontSize: 12, marginTop: 6 },
    mismatch: { color: c.danger, fontSize: 12, marginTop: 6 },
    error: { color: c.danger, fontSize: 13, marginTop: 14, lineHeight: 19 },
    primaryBtn: { backgroundColor: c.primaryBg, borderRadius: 28, height: 56, alignItems: "center", justifyContent: "center", marginTop: 22 },
    primaryText: { color: c.primaryFg, fontSize: 16, fontWeight: "600" },
    staffHint: { color: c.muted, fontSize: 12, textAlign: "center", marginTop: 28 },
  });
