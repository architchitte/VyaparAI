import React from "react";
import { useLocalSearchParams } from "expo-router";
import CustomerKhataDetailScreen from "../khata/[customerId]";

export default function CustomerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <CustomerKhataDetailScreen customerIdOverride={id} />;
}
