/**
 * TAPD — Simple line icons built from Views (no extra packages needed).
 */
import React from "react";
import { View } from "react-native";

export type IconName =
  | "user" | "signout" | "sun" | "moon" | "lock" | "nfc" | "check"
  | "share" | "chevronRight" | "chevronLeft" | "pin";

interface Props {
  name: IconName;
  size?: number;
  color: string;
  /** Background color behind the icon (only used by the moon). */
  cut?: string;
}

export function Icon({ name, size = 22, color, cut = "transparent" }: Props) {
  const s = size;
  const w = Math.max(1.5, s * 0.08);
  const box = { width: s, height: s };

  switch (name) {
    case "user":
      return (
        <View style={[box, { alignItems: "center" }]}>
          <View style={{ width: s * 0.4, height: s * 0.4, borderRadius: s * 0.2, borderWidth: w, borderColor: color, marginTop: s * 0.04 }} />
          <View
            style={{
              width: s * 0.78, height: s * 0.36, marginTop: s * 0.1,
              borderTopLeftRadius: s * 0.39, borderTopRightRadius: s * 0.39,
              borderWidth: w, borderBottomWidth: 0, borderColor: color,
            }}
          />
        </View>
      );

    case "signout":
      return (
        <View style={box}>
          <View
            style={{
              position: "absolute", left: s * 0.1, top: s * 0.12, width: s * 0.42, height: s * 0.76,
              borderWidth: w, borderRightWidth: 0, borderColor: color,
              borderTopLeftRadius: s * 0.08, borderBottomLeftRadius: s * 0.08,
            }}
          />
          <View style={{ position: "absolute", left: s * 0.36, top: s * 0.5 - w / 2, width: s * 0.54, height: w, backgroundColor: color }} />
          <View
            style={{
              position: "absolute", left: s * 0.562, top: s * 0.36, width: s * 0.28, height: s * 0.28,
              borderTopWidth: w, borderRightWidth: w, borderColor: color, transform: [{ rotate: "45deg" }],
            }}
          />
        </View>
      );

    case "sun":
      return (
        <View style={box}>
          <View
            style={{
              position: "absolute", left: s * 0.32, top: s * 0.32, width: s * 0.36, height: s * 0.36,
              borderRadius: s * 0.18, borderWidth: w, borderColor: color,
            }}
          />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <View
              key={a}
              style={{ position: "absolute", left: 0, top: 0, width: s, height: s, alignItems: "center", transform: [{ rotate: `${a}deg` }] }}
            >
              <View style={{ width: w, height: s * 0.14, borderRadius: w / 2, backgroundColor: color }} />
            </View>
          ))}
        </View>
      );

    case "moon":
      return (
        <View style={box}>
          <View style={{ position: "absolute", left: s * 0.12, top: s * 0.16, width: s * 0.72, height: s * 0.72, borderRadius: s * 0.36, backgroundColor: color }} />
          <View style={{ position: "absolute", left: s * 0.4, top: s * 0.04, width: s * 0.62, height: s * 0.62, borderRadius: s * 0.31, backgroundColor: cut }} />
        </View>
      );

    case "lock":
      return (
        <View style={[box, { alignItems: "center" }]}>
          <View
            style={{
              width: s * 0.46, height: s * 0.36, marginTop: s * 0.06,
              borderTopLeftRadius: s * 0.23, borderTopRightRadius: s * 0.23,
              borderWidth: w * 1.2, borderBottomWidth: 0, borderColor: color,
            }}
          />
          <View style={{ width: s * 0.72, height: s * 0.46, borderRadius: s * 0.1, backgroundColor: color }} />
        </View>
      );

    case "nfc":
      return (
        <View style={box}>
          {[0.44, 0.74, 1.04].map((d) => (
            <View
              key={d}
              style={{
                position: "absolute", left: s * 0.2 - (s * d) / 2, top: s * 0.5 - (s * d) / 2,
                width: s * d, height: s * d, borderRadius: (s * d) / 2, borderWidth: w * 1.2,
                borderColor: "transparent", borderRightColor: color,
              }}
            />
          ))}
        </View>
      );

    case "check":
      return (
        <View style={[box, { alignItems: "center", justifyContent: "center" }]}>
          <View
            style={{
              width: s * 0.62, height: s * 0.34, marginTop: -s * 0.08,
              borderLeftWidth: w * 1.5, borderBottomWidth: w * 1.5, borderColor: color, transform: [{ rotate: "-45deg" }],
            }}
          />
        </View>
      );

    case "share": {
      const dot = s * 0.22;
      const len = s * 0.6708;
      const line = (midY: number, angle: number) => (
        <View
          key={angle}
          style={{
            position: "absolute", left: s * 0.48 - len / 2, top: midY - w / 2, width: len, height: w,
            backgroundColor: color, transform: [{ rotate: `${angle}deg` }],
          }}
        />
      );
      const circle = (cx: number, cy: number) => (
        <View
          key={`${cx}-${cy}`}
          style={{ position: "absolute", left: cx - dot / 2, top: cy - dot / 2, width: dot, height: dot, borderRadius: dot / 2, backgroundColor: color }}
        />
      );
      return (
        <View style={box}>
          {line(s * 0.35, -26.565)}
          {line(s * 0.65, 26.565)}
          {circle(s * 0.18, s * 0.5)}
          {circle(s * 0.78, s * 0.2)}
          {circle(s * 0.78, s * 0.8)}
        </View>
      );
    }

    case "chevronRight":
      return (
        <View style={[box, { alignItems: "center", justifyContent: "center" }]}>
          <View style={{ width: s * 0.46, height: s * 0.46, marginLeft: -s * 0.12, borderTopWidth: w, borderRightWidth: w, borderColor: color, transform: [{ rotate: "45deg" }] }} />
        </View>
      );

    case "chevronLeft":
      return (
        <View style={[box, { alignItems: "center", justifyContent: "center" }]}>
          <View style={{ width: s * 0.46, height: s * 0.46, marginLeft: s * 0.12, borderLeftWidth: w, borderBottomWidth: w, borderColor: color, transform: [{ rotate: "45deg" }] }} />
        </View>
      );

    case "pin":
      return (
        <View style={[box, { alignItems: "center", justifyContent: "center" }]}>
          <View
            style={{
              width: s * 0.62, height: s * 0.62, borderWidth: w, borderColor: color,
              borderRadius: s * 0.31, borderBottomLeftRadius: 0, transform: [{ rotate: "-45deg" }], marginTop: -s * 0.06,
            }}
          />
          <View style={{ position: "absolute", width: s * 0.16, height: s * 0.16, borderRadius: s * 0.08, backgroundColor: color, top: s * 0.3 }} />
        </View>
      );
  }
}
