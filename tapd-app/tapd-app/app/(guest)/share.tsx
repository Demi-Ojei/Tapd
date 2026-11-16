/**
 * TAPD — Share your key
 * Find someone by @username (exact match only) and send them your room key.
 * Unlimited people. You can take a shared key back at any time.
 */
import React, { useCallback, useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, KeyboardAvoidingView, Platform } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, serifFont, type Palette } from "../../lib/theme";
import { Icon } from "../../components/Icon";
import { Field } from "../../components/Field";
import { getSession, verificationLabel, type PublicProfile, type Session } from "../../lib/auth";
import { getRoomKey, type StoredRoomKey } from "../../lib/secureKeyStore";
import { getSent, lookupUser, removeShare, sendKey, sharingBlockedReason, type Share } from "../../lib/sharing";
import { formatShort } from "../../lib/format";

export default function ShareScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors), [colors]);

  const [session, setSession] = useState<Session | null>(null);
  const [keyData, setKeyData] = useState<StoredRoomKey | null>(null);
  const [sent, setSent] = useState<Share[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<PublicProfile | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const sess = await getSession();
    if (!sess) {
      router.replace("/(auth)/account");
      return;
    }
    setSession(sess);
    setKeyData(await getRoomKey(1));
    setSent(await getSent(sess.username));
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(guest)/");
  };

  const blocked = session ? sharingBlockedReason(session) : null;

  const handleFind = async () => {
    if (!session || !query.trim()) return;
    setError("");
    setNotice("");
    setFound(null);
    setBusy(true);
    const result = await lookupUser(session, query);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setFound(result.value);
  };

  const handleSend = async () => {
    if (!session || !found || !keyData) return;
    setError("");
    setBusy(true);
    const result = await sendKey(session, found, keyData);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setNotice(`Key sent to ${found.name} (@${found.username}).`);
    setFound(null);
    setQuery("");
    setSent(await getSent(session.username));
  };

  const handleRemove = async (id: string) => {
    if (!session) return;
    await removeShare(session, id);
    setSent(await getSent(session.username));
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={s.screen}>
        <ScrollView contentContainerStyle={[s.scroll, { paddingTop: Math.max(insets.top, 16) + 4 }]} keyboardShouldPersistTaps="handled">
          <Pressable onPress={goBack} style={s.backRow} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
            <Icon name="chevronLeft" size={24} color={colors.accent} />
            <Text style={s.backText}>Back</Text>
          </Pressable>

          <Text style={s.title}>Share your key</Text>
          <Text style={s.sub}>Send your room key to anyone with a Tapd account. There's no limit on how many people.</Text>

          {keyData && (
            <View style={s.keyStrip}>
              <Icon name="lock" size={20} color={colors.cardGold} />
              <View style={{ flex: 1 }}>
                <Text style={s.keyStripTitle}>Room {keyData.roomNumber}, {keyData.hotelName}</Text>
                <Text style={s.keyStripSub}>{formatShort(keyData.checkIn)} to {formatShort(keyData.checkOut)}</Text>
              </View>
            </View>
          )}

          {blocked ? (
            <View style={s.blocked}>
              <Text style={s.blockedText}>{blocked}</Text>
            </View>
          ) : (
            <>
              <Field
                label="Find someone by @username"
                value={query}
                onChangeText={(t) => {
                  setQuery(t);
                  setFound(null);
                  setError("");
                }}
                placeholder="@their_username"
                maxLength={21}
                onSubmitEditing={handleFind}
              />
              <Pressable style={[s.secondaryBtn, (!query.trim() || busy) && { opacity: 0.4 }]} onPress={handleFind} disabled={!query.trim() || busy}>
                {busy && !found ? <ActivityIndicator color={colors.fg} /> : <Text style={s.secondaryText}>Find</Text>}
              </Pressable>

              {error ? <Text style={s.error}>{error}</Text> : null}
              {notice ? <Text style={s.notice}>{notice}</Text> : null}

              {found && (
                <View style={s.result}>
                  <View style={s.avatar}>
                    <Icon name="user" size={24} color={colors.cardGold} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.resultName}>{found.name}</Text>
                    <Text style={s.resultHandle}>@{found.username}</Text>
                    <Text style={s.resultMeta}>
                      {found.ageGroup === "teen" ? "Minor account" : "Adult account"}, {verificationLabel(found.idStatus).toLowerCase()}
                    </Text>
                  </View>
                </View>
              )}
              {found && (
                <Pressable style={[s.primaryBtn, busy && { opacity: 0.6 }]} onPress={handleSend} disabled={busy}>
                  {busy ? <ActivityIndicator color={colors.primaryFg} /> : <Text style={s.primaryText}>Send key to @{found.username}</Text>}
                </Pressable>
              )}
            </>
          )}

          <Text style={s.sectionLabel}>Shared with</Text>
          {sent.length === 0 ? (
            <Text style={s.empty}>You haven't shared this key yet.</Text>
          ) : (
            sent.map((sh) => (
              <View key={sh.id} style={s.sentRow}>
                <View style={{ flex: 1 }}>
                  <Text style={s.sentName}>{sh.toName}</Text>
                  <Text style={s.sentHandle}>@{sh.toUsername}</Text>
                </View>
                <Pressable onPress={() => handleRemove(sh.id)} style={s.removeBtn} accessibilityRole="button" accessibilityLabel={`Remove ${sh.toUsername}`}>
                  <Text style={s.removeText}>Remove</Text>
                </Pressable>
              </View>
            ))
          )}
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
    title: { color: c.fg, fontSize: 34, fontFamily: serifFont, lineHeight: 40, marginTop: 4 },
    sub: { color: c.muted, fontSize: 14, lineHeight: 20, marginTop: 6 },
    keyStrip: {
      flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.card, borderRadius: 16,
      borderWidth: 1, borderColor: c.cardBorder, paddingVertical: 14, paddingHorizontal: 16, marginTop: 18,
    },
    keyStripTitle: { color: c.cardText, fontSize: 15, fontWeight: "500" },
    keyStripSub: { color: c.cardMuted, fontSize: 12, marginTop: 2 },
    blocked: { marginTop: 20, backgroundColor: c.panel, borderWidth: 1, borderColor: c.panelBorder, borderRadius: 14, padding: 16 },
    blockedText: { color: c.muted, fontSize: 14, lineHeight: 20 },
    secondaryBtn: { marginTop: 12, height: 48, borderRadius: 24, borderWidth: 1.5, borderColor: c.fg, alignItems: "center", justifyContent: "center" },
    secondaryText: { color: c.fg, fontSize: 15, fontWeight: "500" },
    error: { color: c.danger, fontSize: 13, marginTop: 14, lineHeight: 19 },
    notice: { color: c.ok, fontSize: 14, marginTop: 14, lineHeight: 20 },
    result: {
      flexDirection: "row", alignItems: "center", gap: 14, marginTop: 16, backgroundColor: c.panel,
      borderWidth: 1, borderColor: c.panelBorder, borderRadius: 16, padding: 16,
    },
    avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: c.card, alignItems: "center", justifyContent: "center" },
    resultName: { color: c.fg, fontSize: 16, fontWeight: "500" },
    resultHandle: { color: c.accent, fontSize: 14, marginTop: 1 },
    resultMeta: { color: c.muted, fontSize: 12, marginTop: 3 },
    primaryBtn: { backgroundColor: c.primaryBg, borderRadius: 28, height: 56, alignItems: "center", justifyContent: "center", marginTop: 14 },
    primaryText: { color: c.primaryFg, fontSize: 16, fontWeight: "600" },
    sectionLabel: { color: c.muted, fontSize: 11, letterSpacing: 2, textTransform: "uppercase", marginTop: 30, marginBottom: 10 },
    empty: { color: c.muted, fontSize: 14 },
    sentRow: {
      flexDirection: "row", alignItems: "center", backgroundColor: c.panel, borderWidth: 1, borderColor: c.panelBorder,
      borderRadius: 14, paddingLeft: 16, marginBottom: 10, minHeight: 60,
    },
    sentName: { color: c.fg, fontSize: 15, fontWeight: "500" },
    sentHandle: { color: c.muted, fontSize: 13, marginTop: 1 },
    removeBtn: { minWidth: 72, minHeight: 60, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 },
    removeText: { color: c.danger, fontSize: 14 },
  });
