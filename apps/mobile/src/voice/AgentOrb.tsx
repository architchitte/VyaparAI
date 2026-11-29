import React, { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Stop } from "react-native-svg";
import { COLORS } from "@/theme/tokens";
import type { AgentStatus } from "./VoiceAgentProvider";

const SIZE = 168;

export function AgentOrb({ status, level }: { status: AgentStatus; level: number }) {
  const scale = useSharedValue(1);
  const rotation = useSharedValue(0);
  const ring = useSharedValue(0);

  useEffect(() => {
    cancelAnimation(scale);
    cancelAnimation(rotation);
    if (status === "idle") {
      scale.set(
        withRepeat(
          withSequence(
            withTiming(1.05, { duration: 2000, easing: Easing.inOut(Easing.sin) }),
            withTiming(0.97, { duration: 2000, easing: Easing.inOut(Easing.sin) }),
          ),
          -1,
        ),
      );
    } else if (status === "speaking") {
      scale.set(withRepeat(withSequence(withTiming(1.1, { duration: 280 }), withTiming(0.98, { duration: 320 })), -1));
    } else if (status === "thinking") {
      scale.set(withTiming(0.94, { duration: 300 }));
      rotation.set(0);
      rotation.set(withRepeat(withTiming(360, { duration: 1100, easing: Easing.linear }), -1));
    }
    ring.set(withTiming(status === "thinking" ? 1 : 0, { duration: 250 }));
  }, [status, scale, rotation, ring]);

  // Listening: follow mic metering.
  useEffect(() => {
    if (status === "listening") scale.set(withTiming(1 + level * 0.35, { duration: 120 }));
  }, [status, level, scale]);

  const orbStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const ringStyle = useAnimatedStyle(() => ({
    opacity: ring.value,
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const core = status === "listening" ? COLORS.saffron : COLORS.primary;

  return (
    <View style={styles.stage} accessibilityLabel={`Agent ${status}`}>
      <Animated.View style={[styles.layer, ringStyle]}>
        <Svg width={SIZE + 36} height={SIZE + 36}>
          <Defs>
            <LinearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={COLORS.primary} stopOpacity="1" />
              <Stop offset="0.6" stopColor={COLORS.saffron} stopOpacity="0.8" />
              <Stop offset="1" stopColor={COLORS.primary} stopOpacity="0" />
            </LinearGradient>
          </Defs>
          <Circle
            cx={(SIZE + 36) / 2}
            cy={(SIZE + 36) / 2}
            r={SIZE / 2 + 10}
            stroke="url(#ring)"
            strokeWidth={6}
            strokeLinecap="round"
            strokeDasharray={`${Math.PI * (SIZE + 20) * 0.7} ${Math.PI * (SIZE + 20)}`}
            fill="none"
          />
        </Svg>
      </Animated.View>
      <Animated.View style={[styles.layer, orbStyle]}>
        <Svg width={SIZE} height={SIZE}>
          <Defs>
            <RadialGradient id="orb" cx="38%" cy="32%" r="70%">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.85" />
              <Stop offset="0.35" stopColor={core} stopOpacity="0.9" />
              <Stop offset="1" stopColor={core} stopOpacity="1" />
            </RadialGradient>
            <RadialGradient id="halo" cx="50%" cy="50%" r="50%">
              <Stop offset="0.6" stopColor={core} stopOpacity="0.25" />
              <Stop offset="1" stopColor={core} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2} fill="url(#halo)" />
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - 22} fill="url(#orb)" />
        </Svg>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { width: SIZE + 36, height: SIZE + 36, alignItems: "center", justifyContent: "center" },
  layer: { position: "absolute", alignItems: "center", justifyContent: "center" },
});
