/**
 * TAPD — Step 2 of 2: age check
 *
 * 18 or older -> ID scan (DEMO placeholder until Persona is connected)
 * 13 to 17    -> parent or guardian gets a 6 digit code (DEMO: shown on screen)
 * Under 13    -> no account; a parent's key opens the room
 *
 * Nothing about the ID is read or saved in this prototype.
 */
import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, serifFont, type Palette } from "../../lib/theme";
import { Icon } from "../../components/Icon";
import { Field } from "../../components/Field";
import { createAccount, type AgeGroup, type IdStatus } from "../../lib/auth";
import { normalizeEmail, parseGuardianContact } from "../../lib/authRules";
import {
  clearGuardianCheck, clearPending, confirmGuardianCode, getGuardianContact, getPending, startGuardianCheck,
} from "../../lib/pendingSignup";

type Step = "age" | "scan" | "scanning" | "scanned" | "guardian" | "code" | "under13";

export default function VerifyScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors), [colors]);

  const [step, setStep] = useState<Step>("age");
  const [contactText, setContactText] = useState("");
  const [codeText, setCodeText] = useState("");
  const [demoCode, setDemoCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!getPending()) router.replace("/(auth)/account");
  }, []);

  const goBack = () => {
    setError("");
    if (step === "age") {
      if (router.canGoBack()) router.back();
      else router.replace("/(auth)/account");
    } else if (step === "code") setStep("guardian");
    else setStep("age");
  };

  const runScan = () => {
    setStep("scanning");
    setTimeout(() => setStep("scanned"), 1800);
  };

  const finish = async (ageGroup: AgeGroup, idStatus: IdStatus, guardianMasked?: string) => {
    const p = getPending();
    if (!p) {
      router.replace("/(auth)/account");
      return;
    }
    setBusy(true);
    setError("");
    const result = await createAccount({ ...p, ageGroup, idStatus, guardianMasked });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    clearPending();
    clearGuardianCheck();
    router.replace("/(guest)/");
  };

  const sendCode = () => {
    setError("");
    const contact = parseGuardianContact(contactText);
    if (!contact) {
      setError("Enter a parent or guardian's email or 10 digit phone number.");
      return;
    }
    const p = getPending();
    if (p && contact.kind === "email" && contact.value === normalizeEmail(p.email)) {
      setError("Use your parent or guardian's contact, not your own.");
      return;
    }
    setDemoCode(startGuardianCheck(contact));
    setCodeText("");
    setStep("code");
  };

  const checkCode = async () => {
    setError("");
    const result = confirmGuardianCode(codeText);
    if (result === "ok") {
      const contact = getGuardianContact();
      await finish("teen", "guardian_verified", contact?.masked);
    } else if (result === "wrong") setError("That code doesn't match. Check it and try again.");
    else if (result === "expired") setError("That code expired. Send a new one.");
    else if (result === "locked") setError("Too many tries. Send a new code.");
    else setError("Send a code first.");
  };

  const contact = getGuardianContact();
  const Option = ({ title, sub, onPress }: { title: string; sub: string; onPress: () => void }) => (
    <Pressable style={s.option} onPress={onPress} accessibilityRole="button">
      <View style={{ flex: 1 }}>
        <Text style={s.optionTitle}>{title}</Text>
        <Text style={s.optionSub}>{sub}</Text>
      </View>
      <Icon name="chevronRight" size={22} color={colors.accent} />
    </Pressable>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={s.screen}>
        <ScrollView contentContainerStyle={[s.scroll, { paddingTop: Math.max(insets.top, 16) + 4 }]} keyboardShouldPersistTaps="handled">
          <Pressable onPress={goBack} style={s.backRow} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
            <Icon name="chevronLeft" size={24} color={colors.accent} />
            <Text style={s.backText}>Back</Text>
          </Pressable>
          <Text style={s.step}>Step 2 of 2</Text>

          {step === "age" && (
            <>
              <Text style={s.title}>How old are you?</Text>
              <Text style={s.sub}>This keeps key sharing safe. Pick the one that fits.</Text>
              <View style={{ marginTop: 20, gap: 12 }}>
                <Option title="18 or older" sub="Verify with a government ID" onPress={() => setStep("scan")} />
                <Option title="13 to 17" sub="A parent or guardian confirms with a code" onPress={() => setStep("guardian")} />
                <Option title="Under 13" sub="Tapd accounts start at age 13" onPress={() => setStep("under13")} />
              </View>
            </>
          )}

          {(step === "scan" || step === "scanning" || step === "scanned") && (
            <>
              <Text style={s.title}>Verify your ID</Text>
              <Text style={s.sub}>
                Scan a government ID once so other people can find you and send you keys. You won't need to do this again.
              </Text>
              <View style={s.scanBox}>
                {step === "scan" && <Text style={s.scanText}>Place your ID in the frame</Text>}
                {step === "scanning" && (
                  <>
                    <ActivityIndicator color={colors.accent} />
                    <Text style={[s.scanText, { marginTop: 12 }]}>Scanning</Text>
                  </>
                )}
                {step === "scanned" && (
                  <>
                    <Icon name="check" size={44} color={colors.ok} />
                    <Text style={[s.scanText, { color: colors.ok, marginTop: 6 }]}>ID check passed (demo)</Text>
                  </>
                )}
              </View>
              <Text style={s.demoNote}>Demo mode: no camera is used and no ID is saved. Persona will do the real check.</Text>
              {step === "scan" && (
                <Pressable style={s.primaryBtn} onPress={runScan}>
                  <Text style={s.primaryText}>Scan ID (demo)</Text>
                </Pressable>
              )}
              {step === "scanned" && (
                <Pressable style={[s.primaryBtn, busy && { opacity: 0.6 }]} onPress={() => finish("adult", "demo_id")} disabled={busy}>
                  {busy ? <ActivityIndicator color={colors.primaryFg} /> : <Text style={s.primaryText}>Create account</Text>}
                </Pressable>
              )}
            </>
          )}

          {step === "guardian" && (
            <>
              <Text style={s.title}>Parent or guardian</Text>
              <Text style={s.sub}>
                Enter the email or phone number of a parent or guardian who is 18 or older. We'll send them a 6 digit code. Ask them to read it to you.
              </Text>
              <Field
                label="Parent or guardian email or phone"
                value={contactText}
                onChangeText={setContactText}
                placeholder="parent@example.com or (512) 555 0123"
                keyboardType="email-address"
                maxLength={120}
                onSubmitEditing={sendCode}
              />
              <Pressable style={[s.primaryBtn, !contactText.trim() && { opacity: 0.4 }]} onPress={sendCode} disabled={!contactText.trim()}>
                <Text style={s.primaryText}>Send code</Text>
              </Pressable>
            </>
          )}

          {step === "code" && (
            <>
              <Text style={s.title}>Enter the code</Text>
              <Text style={s.sub}>We sent a 6 digit code to {contact?.masked}. Ask your parent or guardian to read it to you.</Text>
              <View style={s.demoBox}>
                <Text style={s.demoBoxLabel}>Demo only: nothing is actually sent</Text>
                <Text style={s.demoBoxCode}>{demoCode}</Text>
              </View>
              <Field label="6 digit code" value={codeText} onChangeText={(t) => setCodeText(t.replace(/\D/g, ""))} keyboardType="number-pad" maxLength={6} onSubmitEditing={checkCode} />
              <Pressable style={[s.primaryBtn, (codeText.length !== 6 || busy) && { opacity: 0.4 }]} onPress={checkCode} disabled={codeText.length !== 6 || busy}>
                {busy ? <ActivityIndicator color={colors.primaryFg} /> : <Text style={s.primaryText}>Verify and create account</Text>}
              </Pressable>
              <Pressable style={s.textBtn} onPress={sendCode}>
                <Text style={s.link}>Send a new code</Text>
              </Pressable>
            </>
          )}

          {step === "under13" && (
            <>
              <Text style={s.title}>Tapd starts at age 13</Text>
              <Text style={s.sub}>
                Kids under 13 can't have their own account. A parent or guardian's key opens the room for the whole family.
              </Text>
            </>
          )}

          {error ? <Text style={s.error}>{error}</Text> : null}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    scroll: { paddingHorizontal: 24, paddingBottom: 48 },
    backRow: { flexDirection: "row", alignItems: "center", minHeight: 44, alignSelf: "flex-start" },
    backText: { color: c.accent, fontSize: 14, marginLeft: 2 },
    step: { color: c.accent, fontSize: 11, letterSpacing: 2, textTransform: "uppercase", marginTop: 4 },
    title: { color: c.fg, fontSize: 32, fontFamily: serifFont, lineHeight: 38, marginTop: 6 },
    sub: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 6 },
    option: {
      flexDirection: "row", alignItems: "center", backgroundColor: c.panel, borderRadius: 16,
      borderWidth: 1, borderColor: c.panelBorder, padding: 18, minHeight: 68,
    },
    optionTitle: { color: c.fg, fontSize: 16, fontWeight: "500" },
    optionSub: { color: c.muted, fontSize: 13, marginTop: 2 },
    scanBox: {
      marginTop: 20, height: 190, borderRadius: 18, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.accent,
      alignItems: "center", justifyContent: "center", backgroundColor: c.panel,
    },
    scanText: { color: c.muted, fontSize: 14 },
    demoNote: { color: c.muted, fontSize: 12, textAlign: "center", marginTop: 10 },
    demoBox: { marginTop: 16, borderRadius: 14, borderWidth: 1, borderColor: c.accent, padding: 14, alignItems: "center", backgroundColor: c.panel },
    demoBoxLabel: { color: c.muted, fontSize: 11, letterSpacing: 1, textTransform: "uppercase" },
    demoBoxCode: { color: c.fg, fontSize: 30, letterSpacing: 6, marginTop: 6, fontWeight: "500" },
    primaryBtn: { backgroundColor: c.primaryBg, borderRadius: 28, height: 56, alignItems: "center", justifyContent: "center", marginTop: 22 },
    primaryText: { color: c.primaryFg, fontSize: 16, fontWeight: "600" },
    textBtn: { minHeight: 44, alignItems: "center", justifyContent: "center", marginTop: 6 },
    link: { color: c.accent, fontSize: 14, textDecorationLine: "underline" },
    error: { color: c.danger, fontSize: 13, marginTop: 14, lineHeight: 19 },
  });
