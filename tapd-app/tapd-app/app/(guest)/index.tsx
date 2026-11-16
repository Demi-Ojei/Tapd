/**
 * TAPD — Guest Home (Ivory Concierge design)
 * Shows your key, plus any keys other people shared with you.
 */
import React, { useCallback, useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, RefreshControl, ActivityIndicator, Pressable } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, serifFont, type Palette } from "../../lib/theme";
import { KeyCard } from "../../components/KeyCard";
import { UnlockCircle } from "../../components/UnlockCircle";
import { ThemeToggle } from "../../components/ThemeToggle";
import { Icon } from "../../components/Icon";
import { useUnlockDoor } from "../../lib/useUnlockDoor";
import { getRoomKey, type StoredRoomKey } from "../../lib/secureKeyStore";
import { getSession, signOut } from "../../lib/auth";
import { getReceived, type Share } from "../../lib/sharing";
import { formatShort } from "../../lib/format";

const CURRENT_RESERVATION_ID = 1;

export default function GuestHomeScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors), [colors]);

  const [keyData, setKeyData] = useState<StoredRoomKey | null>(null);
  const [received, setReceived] = useState<Share[]>([]);
  const [activeShareId, setActiveShareId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const { status, message, unlock, reset } = useUnlockDoor();

  const loadKey = useCallback(async () => {
    const session = await getSession();
    if (!session) {
      router.replace("/(auth)/account");
      return;
    }
    setKeyData(await getRoomKey(CURRENT_RESERVATION_ID));
    const shares = await getReceived(session.username);
    setReceived(shares);
    setActiveShareId((cur) => (cur && shares.some((x) => x.id === cur) ? cur : null));
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadKey();
    }, [loadKey])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadKey();
    setRefreshing(false);
  }, [loadKey]);

  const activeShare = received.find((x) => x.id === activeShareId) ?? null;
  const shownKey = activeShare ? activeShare.key : keyData;

  const handleUnlock = useCallback(async () => {
    if (!shownKey) return;
    const result = await unlock(shownKey);
    setTimeout(reset, result.status === "granted" ? 2500 : 2000);
  }, [shownKey, unlock, reset]);

  const handleSignOut = useCallback(async () => {
    await signOut();
    router.replace("/(auth)/account");
  }, []);

  if (loading) {
    return (
      <View style={[s.screen, { alignItems: "center", justifyContent: "center" }]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <ScrollView
        contentContainerStyle={[s.scroll, { paddingTop: Math.max(insets.top, 16) + 8 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        <View style={s.headerRow}>
          <View>
            <Text style={s.wordmark}>Tapd</Text>
            <Text style={s.tagline}>Access made easy</Text>
            <View style={s.iconRow}>
              <Pressable style={s.iconItem} onPress={() => router.push("/(guest)/profile")} accessibilityRole="button" accessibilityLabel="Account">
                <View style={s.iconCircle}>
                  <Icon name="user" size={22} color={colors.fg} />
                </View>
                <Text style={s.iconLabel}>Account</Text>
              </Pressable>
              <Pressable style={s.iconItem} onPress={handleSignOut} accessibilityRole="button" accessibilityLabel="Sign out">
                <View style={s.iconCircle}>
                  <Icon name="signout" size={22} color={colors.fg} />
                </View>
                <Text style={s.iconLabel}>Sign out</Text>
              </Pressable>
            </View>
          </View>

          <View style={s.rightCluster}>
            <ThemeToggle />
            <Pressable onPress={() => router.push("/how-it-works")} style={s.linkBtn} accessibilityRole="link">
              <Text style={s.link}>How it works</Text>
            </Pressable>
          </View>
        </View>

        {!shownKey ? (
          <View style={s.empty}>
            <Text style={s.emptyTitle}>No upcoming stay</Text>
            <Text style={s.emptyBody}>Your room key will appear here automatically once your hotel checks you in.</Text>
          </View>
        ) : (
          <>
            <Text style={s.heading}>{activeShare ? "Shared with you" : "Your stay is ready"}</Text>
            <Text style={s.sub}>
              {activeShare
                ? `${activeShare.fromName} (@${activeShare.fromUsername}) shared this key with you.`
                : "Your key is active until check-out."}
            </Text>

            {activeShare && (
              <Pressable style={s.backToMine} onPress={() => setActiveShareId(null)} accessibilityRole="button">
                <Icon name="chevronLeft" size={20} color={colors.accent} />
                <Text style={s.backToMineText}>Back to my key</Text>
              </Pressable>
            )}

            <View style={{ marginTop: 18 }}>
              <KeyCard keyData={shownKey} />
            </View>

            <UnlockCircle status={status} message={message} onPress={handleUnlock} />

            {!activeShare && (
              <Pressable style={s.shareBtn} onPress={() => router.push("/(guest)/share")} accessibilityRole="button" accessibilityLabel="Share with a guest">
                <Icon name="share" size={20} color={colors.fg} />
                <Text style={s.shareText}>Share with a guest</Text>
              </Pressable>
            )}

            <Text style={s.footer}>Key expires {formatShort(shownKey.checkOut)} at 11:00 AM</Text>

            {received.length > 0 && (
              <View style={{ marginTop: 28 }}>
                <Text style={s.sectionLabel}>Keys shared with you</Text>
                {received.map((sh) => (
                  <Pressable
                    key={sh.id}
                    style={[s.sharedRow, activeShareId === sh.id && { borderColor: colors.accent }]}
                    onPress={() => setActiveShareId(sh.id)}
                    accessibilityRole="button"
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.sharedTitle}>Room {sh.key.roomNumber}, {sh.key.hotelName}</Text>
                      <Text style={s.sharedSub}>
                        From {sh.fromName} (@{sh.fromUsername}), {formatShort(sh.key.checkIn)} to {formatShort(sh.key.checkOut)}
                      </Text>
                    </View>
                    <Text style={s.useText}>{activeShareId === sh.id ? "In use" : "Use key"}</Text>
                  </Pressable>
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    scroll: { paddingHorizontal: 24, paddingBottom: 32 },
    headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
    wordmark: { color: c.fg, fontSize: 30, fontFamily: serifFont, lineHeight: 34 },
    tagline: { color: c.accent, fontSize: 9, letterSpacing: 2, textTransform: "uppercase", marginTop: 2 },
    iconRow: { flexDirection: "row", gap: 12, marginTop: 10 },
    iconItem: { width: 64, alignItems: "center", gap: 4 },
    iconCircle: {
      width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: c.ctrlBorder,
      backgroundColor: c.ctrl, alignItems: "center", justifyContent: "center",
    },
    iconLabel: { color: c.muted, fontSize: 11 },
    rightCluster: { alignItems: "flex-end", gap: 2 },
    linkBtn: { minHeight: 44, justifyContent: "center" },
    link: { color: c.accent, fontSize: 13, textDecorationLine: "underline" },
    heading: { color: c.fg, fontSize: 34, fontFamily: serifFont, lineHeight: 40, marginTop: 14 },
    sub: { color: c.muted, fontSize: 14, marginTop: 6, lineHeight: 20 },
    backToMine: { flexDirection: "row", alignItems: "center", minHeight: 44, alignSelf: "flex-start" },
    backToMineText: { color: c.accent, fontSize: 14, marginLeft: 2 },
    shareBtn: {
      marginTop: 16, height: 52, borderRadius: 26, borderWidth: 1.5, borderColor: c.fg,
      flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10,
    },
    shareText: { color: c.fg, fontSize: 15, fontWeight: "500" },
    footer: { color: c.muted, fontSize: 12, textAlign: "center", marginTop: 18 },
    sectionLabel: { color: c.muted, fontSize: 11, letterSpacing: 2, textTransform: "uppercase", marginBottom: 10 },
    sharedRow: {
      flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: c.panel, borderWidth: 1,
      borderColor: c.panelBorder, borderRadius: 16, padding: 16, marginBottom: 10, minHeight: 64,
    },
    sharedTitle: { color: c.fg, fontSize: 15, fontWeight: "500" },
    sharedSub: { color: c.muted, fontSize: 12, marginTop: 2, lineHeight: 17 },
    useText: { color: c.accent, fontSize: 14 },
    empty: { marginTop: 80, alignItems: "center", paddingHorizontal: 24 },
    emptyTitle: { color: c.fg, fontSize: 22, fontFamily: serifFont, marginBottom: 8 },
    emptyBody: { color: c.muted, fontSize: 14, textAlign: "center", lineHeight: 21 },
  });
