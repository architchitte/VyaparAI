import { Platform } from "react-native";
import * as Haptics from "expo-haptics";

export function hapticSuccess(): void {
  if (Platform.OS === "web") return;
  try {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  } catch {
    // ignore on unsupported devices
  }
}

export function hapticLight(): void {
  if (Platform.OS === "web") return;
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  } catch {
    // ignore on unsupported devices
  }
}
