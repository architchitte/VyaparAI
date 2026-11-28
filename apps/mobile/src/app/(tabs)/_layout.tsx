import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router";
import type { ComponentProps } from "react";
import type { ColorValue } from "react-native";

type IconName = ComponentProps<typeof Ionicons>["name"];

const PAYTM_BLUE = "#00BAF2";
const PAYTM_NAVY = "#002E6E";

function tabIcon(name: IconName) {
  return ({ color, size }: { color: ColorValue; size: number }) => (
    <Ionicons name={name} color={color as string} size={size} />
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: PAYTM_BLUE,
        tabBarInactiveTintColor: "#6B7280",
        headerTitleStyle: { color: PAYTM_NAVY },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "होम", tabBarIcon: tabIcon("home-outline") }} />
      <Tabs.Screen name="khata" options={{ title: "खाता", tabBarIcon: tabIcon("book-outline") }} />
      <Tabs.Screen
        name="speak"
        options={{
          title: "बोलो",
          tabBarIcon: ({ size }) => <Ionicons name="mic-circle" color={PAYTM_BLUE} size={size + 14} />,
        }}
      />
      <Tabs.Screen
        name="suggestions"
        options={{ title: "सुझाव", tabBarIcon: tabIcon("bulb-outline") }}
      />
      <Tabs.Screen name="stock" options={{ title: "स्टॉक", tabBarIcon: tabIcon("cube-outline") }} />
    </Tabs>
  );
}
