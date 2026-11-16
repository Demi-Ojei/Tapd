/**
 * TAPD — Digital room key card (Ivory Concierge design)
 */
import React from "react";
import { View, Text, StyleSheet } from "react-native";
import { useTheme } from "../lib/theme";
import { formatShort } from "../lib/format";
import { Icon } from "./Icon";
import type { StoredRoomKey } from "../lib/secureKeyStore";

export function KeyCard({ keyData }: { keyData: StoredRoomKey }) {
  const { colors } = useTheme();

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.card, borderColor: colors.cardBorder, shadowColor: colors.shadow,
        },
      ]}
    >
      <View style={styles.topRow}>
        <Text style={[styles.hotel, { color: colors.cardGold }]}>{keyData.hotelName.toUpperCase()}</Text>
        <Icon name="lock" size={20} color={colors.cardGold} />
      </View>

      <Text style={[styles.label, { color: colors.cardMuted }]}>Room</Text>
      <Text style={[styles.room, { color: colors.cardText }]}>{keyData.roomNumber}</Text>

      <View style={styles.dates}>
        <View>
          <Text style={[styles.label, { color: colors.cardMuted, fontSize: 10 }]}>Check-in</Text>
          <Text style={[styles.date, { color: colors.cardText }]}>{formatShort(keyData.checkIn)}</Text>
        </View>
        <View>
          <Text style={[styles.label, { color: colors.cardMuted, fontSize: 10 }]}>Check-out</Text>
          <Text style={[styles.date, { color: colors.cardText }]}>{formatShort(keyData.checkOut)}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 20, borderWidth: 1, paddingVertical: 20, paddingHorizontal: 22,
    shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.25, shadowRadius: 20, elevation: 8,
  },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  hotel: { fontSize: 11, letterSpacing: 2, fontWeight: "500" },
  label: { marginTop: 18, fontSize: 11, letterSpacing: 1, textTransform: "uppercase" },
  room: { fontSize: 60, fontWeight: "400", letterSpacing: -1, lineHeight: 66 },
  dates: { flexDirection: "row", gap: 40, marginTop: 4 },
  date: { fontSize: 15, marginTop: 3 },
});
