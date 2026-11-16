/**
 * Root index — decides where the app starts.
 * Signed in  -> guest home (key card)
 * Signed out -> create account / sign in screen
 */
import React, { useEffect, useState } from "react";
import { View, ActivityIndicator } from "react-native";
import { Redirect } from "expo-router";
import { getSession } from "../lib/auth";
import { useTheme } from "../lib/theme";

export default function Index() {
  const { colors } = useTheme();
  const [target, setTarget] = useState<"/(guest)/" | "/(auth)/account" | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSession().then((session) => {
      if (!cancelled) setTarget(session ? "/(guest)/" : "/(auth)/account");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!target) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return <Redirect href={target} />;
}
