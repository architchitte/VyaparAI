import { StyleSheet, Text, View } from "react-native";

type Props = { title: string; label: string };

/** Temporary screen body until the Stitch designs in /design are implemented. */
export function PlaceholderScreen({ title, label }: Props) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  title: { fontSize: 28, fontWeight: "700", color: "#002E6E" },
  label: { marginTop: 4, fontSize: 13, color: "#6B7280" },
});
