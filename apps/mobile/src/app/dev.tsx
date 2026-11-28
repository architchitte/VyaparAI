import React, { useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, getApiBaseUrl, getDemoDataStatus, useDemoData } from "@/api/client";
import { diagnosticEndpoints, runDiagnosticEndpoint, type DiagnosticEndpoint } from "@/api/diagnostics";
import { useApp } from "@/context/AppContext";
import { Card, Chip, ScreenHeader, SecondaryButton } from "@/components/FoundationUI";
import { COLORS, FONTS, SPACING } from "@/theme/tokens";

const exampleBodies: Record<string, unknown> = {
  paymentLink: { amount: 50, purpose: "other", description: "VyaparAI demo" },
  demoLink: { amount: 50 },
  cashierComplete: { outcome: "success", payerName: "Demo" },
  khataEntry: { customerId: "PASTE_CUSTOMER_ID", type: "credit", amount: 200, note: "Demo entry", source: "manual" },
  createCustomer: { name: "Demo Customer", phone: "9876543210", language: "hi" },
  proposeRegulars: { customerIds: ["PASTE_CUSTOMER_ID"] },
  proposeRestock: { items: [{ itemId: "PASTE_ITEM_ID", qty: 1 }] },
  simulateVisit: { customerId: "PASTE_CUSTOMER_ID", amount: 150 },
  testProposal: { offerAmount: 10 },
  voice: { text: "Suresh ka 200 udhaar likh do", language: "hi", tts: false },
  tts: { text: "नमस्ते", language: "hi" },
};

function exampleInput(endpoint: DiagnosticEndpoint): string {
  const params: Record<string, string> = {};
  for (const key of endpoint.path.matchAll(/:([A-Za-z]+)/g)) params[key[1]] = "PASTE_ID";
  if (endpoint.id === "devJob") params.name = "udhaarScan";
  const query = endpoint.id === "paymentCheck" ? { amount: 50, minutes: 10 } : endpoint.id === "customerSearch" ? { name: "Suresh" } : undefined;
  const body = exampleBodies[endpoint.id] ?? (endpoint.method === "POST" ? {} : undefined);
  return JSON.stringify({ ...(Object.keys(params).length ? { params } : {}), ...(query ? { query } : {}), ...(body ? { body } : {}) }, null, 2);
}

/** Hidden merchant demo diagnostics. Each endpoint runs only after its own tap. */
export default function DevScreen() {
  const insets = useSafeAreaInsets();
  const { realtimeConnected } = useApp();
  const demo = useDemoData();
  const [health, setHealth] = useState<unknown>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [input, setInput] = useState("{}");
  const [result, setResult] = useState<string>("");
  const [running, setRunning] = useState(false);

  const readHealth = async () => {
    setHealthBusy(true);
    try { setHealth(await api.health()); }
    catch (error) { setHealth({ error: error instanceof Error ? error.message : String(error) }); }
    finally { setHealthBusy(false); }
  };

  const run = async (id: string) => {
    const endpoint = diagnosticEndpoints.find((candidate) => candidate.id === id);
    if (!endpoint) return;
    const execute = async () => {
      setSelected(id);
      setRunning(true);
      try {
        const output = await runDiagnosticEndpoint(id, input);
        setResult(JSON.stringify({ provenance: getDemoDataStatus(), data: output }, null, 2));
      } catch (error) {
        setResult(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }, null, 2));
      } finally { setRunning(false); }
    };
    if (endpoint.mutates && process.env.EXPO_PUBLIC_USE_MOCK_API !== "true") {
      if (Platform.OS === "web") {
        if (typeof globalThis.confirm === "function" && globalThis.confirm(`Run live API action?\n${endpoint.method} ${endpoint.label}\nThis may change shop data or queue a message.`)) await execute();
        return;
      }
      Alert.alert("Run live API action?", `${endpoint.method} ${endpoint.label}\nThis may change shop data or queue a message.`, [
        { text: "Cancel", style: "cancel" },
        { text: "Run", onPress: () => { void execute(); } },
      ]);
      return;
    }
    await execute();
  };

  useEffect(() => {
    const timer = setTimeout(() => { void readHealth(); }, 0);
    return () => clearTimeout(timer);
  }, []);

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <ScreenHeader variant="sub-screen-with-back" title="डेव जाँच" subtitle="Developer diagnostics" />
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Card><Text style={styles.label}>API BASE URL</Text><Text selectable style={styles.value}>{getApiBaseUrl()}</Text>
        <View style={styles.row}><Chip label={demo ? "Demo data" : "Live API mode"} tone={demo ? "saffron" : "green"} /><Chip label={realtimeConnected ? "Socket connected" : "Socket offline"} tone={realtimeConnected ? "green" : "red"} /></View>
        <Text style={styles.caption}>Mock flag: {process.env.EXPO_PUBLIC_USE_MOCK_API === "true" ? "on" : "off"}</Text>
        {getDemoDataStatus().reason === "network" && <Text style={styles.caption}>Network fallback served fixture data.</Text>}
      </Card>
      <Card><View style={styles.row}><Text style={styles.heading}>/health</Text><SecondaryButton title={healthBusy ? "Checking…" : "Check"} onPress={() => void readHealth()} disabled={healthBusy} style={styles.smallButton} /></View>
        <Text selectable style={styles.json}>{health === null ? "Tap Check to call /health" : JSON.stringify(health, null, 2)}</Text>
      </Card>
      <Text style={styles.heading}>API endpoints · एपीआई</Text>
      <Text style={styles.caption}>Tap an endpoint to load a sample. Replace PASTE_ID with an ID from Khata, Proposals or Restock, then run it. Write actions need an explicit confirmation.</Text>
      <TextInput multiline value={input} onChangeText={setInput} style={styles.input} placeholder='{"amount": 50}' accessibilityLabel="Endpoint JSON input" autoCapitalize="none" />
      {selected && <SecondaryButton title={running ? "Running…" : `Run ${selected}`} disabled={running} onPress={() => void run(selected)} />}
      {diagnosticEndpoints.map((endpoint) => <Pressable key={endpoint.id} onPress={() => { setSelected(endpoint.id); setInput(exampleInput(endpoint)); setResult(""); }} disabled={running} style={styles.endpoint} accessibilityRole="button"><Text style={styles.method}>{endpoint.method}</Text><Text style={styles.endpointTitle}>{endpoint.label}</Text>{endpoint.mutates && <Text style={styles.write}>WRITE</Text>}</Pressable>)}
      {selected && <Card><Text style={styles.heading}>{selected}</Text><Text selectable style={styles.json}>{result || "Tap Run after reviewing the sample input."}</Text></Card>}
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.white },
  content: { padding: SPACING.md, paddingBottom: 36, gap: SPACING.md },
  label: { fontFamily: FONTS.semibold, color: COLORS.inkSecondary, fontSize: 12, letterSpacing: 0.7 },
  value: { fontFamily: FONTS.medium, color: COLORS.inkPrimary, fontSize: 16, marginTop: 4 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.sm },
  caption: { fontFamily: FONTS.regular, color: COLORS.inkSecondary, fontSize: 13, lineHeight: 19 },
  heading: { fontFamily: FONTS.bold, color: COLORS.inkPrimary, fontSize: 18, flex: 1 },
  smallButton: { width: 120 },
  json: { fontFamily: FONTS.mono, fontSize: 12, lineHeight: 18, color: COLORS.inkPrimary, marginTop: SPACING.sm },
  input: { minHeight: 74, borderColor: COLORS.borderStrong, borderWidth: 1, borderRadius: 12, padding: 12, fontFamily: FONTS.mono, fontSize: 14, color: COLORS.inkPrimary, backgroundColor: COLORS.white },
  endpoint: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, minHeight: 48, borderColor: COLORS.borderDefault, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, backgroundColor: COLORS.white },
  method: { fontFamily: FONTS.bold, color: COLORS.primary, fontSize: 12, width: 42 },
  endpointTitle: { fontFamily: FONTS.medium, color: COLORS.inkPrimary, fontSize: 14, flex: 1 },
  write: { fontFamily: FONTS.bold, color: COLORS.warning, fontSize: 10 },
});
