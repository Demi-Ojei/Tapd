/**
 * TAPD — Account details
 * Name, @username, verification, change password, current location, current hotel.
 */
import React, { useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, ScrollView, Pressable } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, serifFont, type Palette } from "../../lib/theme";
import { Icon } from "../../components/Icon";
import { getSession, verificationLabel, type Session } from "../../lib/auth";
import { getRoomKey, type StoredRoomKey } from "../../lib/secureKeyStore";
import { formatShort } from "../../lib/format";

// Demo value until hotel city and state come from the backend.
const DEMO_LOCATION = "San Antonio, TX";

export default function ProfileScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const s = useMemo(() => makeStyles(colors), [colors]);
  const [session, setSession] = useState<Session | null>(null);
  const [keyData, setKeyData] = useState<StoredRoomKey | null>(null);

  useEffect(() => {
    (async () => {
      const sess = await getSession();
      if (!sess) {
        router.replace("/(auth)/account");
        return;
      }
      setSession(sess);
      setKeyData(await getRoomKey(1));
    })();
  }, []);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(guest)/");
  };

  const displayName = session?.name || "Not set";
  const handle = session?.username ? `@${session.username}` : "Not set";
  const accountType = session?.ageGroup === "teen" ? "Minor account" : "Adult account";

  return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: Math.max(insets.top, 16) + 4 }]}>
        <Pressable onPress={goBack} style={s.backRow} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back">
          <Icon name="chevronLeft" size={24} color={colors.accent} />
          <Text style={s.backText}>Back</Text>
        </Pressable>

        <Text style={s.title}>Account</Text>

        <View style={s.identity}>
          <View style={s.avatar}>
            <Icon name="user" size={30} color={colors.cardGold} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.identityName}>{displayName}</Text>
            <Text style={s.identityHandle}>{handle}</Text>
            <Text style={s.identityEmail} numberOfLines={1}>{session?.email ?? ""}</Text>
          </View>
        </View>

        <View style={s.panel}>
          <View style={s.row}>
            <Text style={s.rowLabel}>Name</Text>
            <Text style={s.rowValue}>{displayName}</Text>
          </View>

          <View style={s.row}>
            <Text style={s.rowLabel}>Username</Text>
            <Text style={s.rowValue}>{handle}</Text>
          </View>

          <View style={s.row}>
            <Text style={s.rowLabel}>Verification</Text>
            <Text style={s.rowValue}>{session ? verificationLabel(session.idStatus) : ""}</Text>
            <Text style={s.rowSub}>{accountType}</Text>
          </View>

          <Pressable
            style={[s.row, s.rowButton]}
            onPress={() => router.push("/(guest)/change-password")}
            accessibilityRole="button"
            accessibilityLabel="Change password"
          >
            <View>
              <Text style={s.rowLabel}>Password</Text>
              <Text style={s.rowValue}>Change password</Text>
            </View>
            <Icon name="chevronRight" size={22} color={colors.accent} />
          </Pressable>

          <View style={s.row}>
            <Text style={s.rowLabel}>Current location</Text>
            <View style={s.inline}>
              <Icon name="pin" size={18} color={colors.accent} />
              <Text style={s.rowValue}>{DEMO_LOCATION}</Text>
            </View>
          </View>

          <View style={[s.row, { borderBottomWidth: 0 }]}>
            <Text style={s.rowLabel}>Current hotel</Text>
            <Text style={s.rowValue}>{keyData?.hotelName ?? "No active stay"}</Text>
            {keyData ? (
              <Text style={s.rowSub}>
                Room {keyData.roomNumber}, {formatShort(keyData.checkIn)} to {formatShort(keyData.checkOut)}
              </Text>
            ) : null}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    scroll: { paddingHorizontal: 24, paddingBottom: 40 },
    backRow: { flexDirection: "row", alignItems: "center", minHeight: 44, alignSelf: "flex-start" },
    backText: { color: c.accent, fontSize: 14, marginLeft: 2 },
    title: { color: c.fg, fontSize: 36, fontFamily: serifFont, lineHeight: 42, marginTop: 4 },
    identity: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 20 },
    avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: c.card, alignItems: "center", justifyContent: "center" },
    identityName: { color: c.fg, fontSize: 18, fontWeight: "500" },
    identityHandle: { color: c.accent, fontSize: 14, marginTop: 1 },
    identityEmail: { color: c.muted, fontSize: 13, marginTop: 2 },
    panel: { marginTop: 24, backgroundColor: c.panel, borderWidth: 1, borderColor: c.panelBorder, borderRadius: 20, overflow: "hidden" },
    row: { paddingVertical: 16, paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: c.panelBorder },
    rowButton: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
    rowLabel: { color: c.muted, fontSize: 11, letterSpacing: 1, textTransform: "uppercase" },
    rowValue: { color: c.fg, fontSize: 16, marginTop: 4 },
    rowSub: { color: c.muted, fontSize: 13, marginTop: 2 },
    inline: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 },
  });
