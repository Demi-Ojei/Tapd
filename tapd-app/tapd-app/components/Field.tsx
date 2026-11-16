/**
 * TAPD — Themed text field (+ password rule checklist)
 */
import React, { useState } from "react";
import { View, Text, TextInput, Pressable, KeyboardTypeOptions } from "react-native";
import { useTheme } from "../lib/theme";
import { checkPassword } from "../lib/authRules";

interface FieldProps {
  label: string;
  value: string;
  onChangeText: (t: string) => void;
  placeholder?: string;
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  maxLength?: number;
  onSubmitEditing?: () => void;
}

export function Field({
  label, value, onChangeText, placeholder, secure, keyboardType,
  autoCapitalize = "none", maxLength, onSubmitEditing,
}: FieldProps) {
  const { colors } = useTheme();
  const [show, setShow] = useState(false);

  return (
    <View style={{ marginTop: 16 }}>
      <Text style={{ color: colors.muted, fontSize: 12, letterSpacing: 0.5, marginBottom: 6 }}>{label}</Text>
      <View
        style={{
          flexDirection: "row", alignItems: "center", backgroundColor: colors.inputBg,
          borderWidth: 1, borderColor: colors.inputBorder, borderRadius: 14, paddingHorizontal: 16,
        }}
      >
        <TextInput
          style={{ flex: 1, paddingVertical: 14, color: colors.fg, fontSize: 15 }}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.placeholder}
          secureTextEntry={!!secure && !show}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          maxLength={maxLength}
          onSubmitEditing={onSubmitEditing}
        />
        {secure ? (
          <Pressable onPress={() => setShow((v) => !v)} hitSlop={8} accessibilityRole="button" accessibilityLabel={show ? "Hide password" : "Show password"}>
            <Text style={{ color: colors.accent, fontSize: 13, marginLeft: 8 }}>{show ? "Hide" : "Show"}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export function PasswordRules({ password }: { password: string }) {
  const { colors } = useTheme();
  const r = checkPassword(password);
  const Row = ({ met, label }: { met: boolean; label: string }) => (
    <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4 }}>
      <Text style={{ width: 18, fontSize: 13, color: met ? colors.ok : colors.placeholder }}>{met ? "✓" : "○"}</Text>
      <Text style={{ fontSize: 12, color: met ? colors.ok : colors.muted }}>{label}</Text>
    </View>
  );
  return (
    <View style={{ marginTop: 8 }}>
      <Row met={r.minLength} label="At least 8 characters" />
      <Row met={r.hasSpecial} label="One special character (! @ # $ % and so on)" />
    </View>
  );
}
