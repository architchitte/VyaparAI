import React, { useEffect, useState } from "react";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/api/client";
import { API_BASE_URL } from "@/config/env";
import { diagnosticEndpoints, runDiagnosticEndpoint, type DiagnosticEndpoint } from "@/api/diagnostics";
import type { VoiceCommandResponse } from "@/api/types";
import { Card, Chip, PrimaryButton, ScreenHeader, SecondaryButton } from "@/components/FoundationUI";
import { useApp } from "@/context/AppContext";
import { useTranslation } from "@/i18n";
import { COLORS, FONTS, SPACING } from "@/theme/tokens";
import { hapticLight, hapticSuccess } from "@/utils/haptics";

const SMOKE_VOICE_PHRASES = [
  "chawal kitna bacha hai",
  "kya kya khatam ho raha hai",
  "chawal ka stock 20 kilo kar do",
  "2 kilo chawal aur 1 tel cash mein bika",
  "cheeni ka rate kya hai",
  "naya vendor jodo Balaji Traders, number 9876543210, chawal aur dal deta hai",
  "Gupta Traders ko 20 kilo chawal aur 10 litre tel ka order bhejo",
  "jo kam hai woh mangwa lo",
  "Gupta Traders ka number kya hai",
  "naya customer jodo Vikram, 9820012345",
  "Suresh ka number badlo 9811122233",
  "Suresh ka dedh sau udhaar likh do",
  "Deepak ne paanch sau de diye",
  "sabse zyada udhaar kiska hai",
  "Vedant ko reminder bhejo",
  "500 aaya kya?",
  "Amit se 600 aaye nahi, reminder bhejo",
  "aaj kitna bika aur UPI kitna hai",
  "aaj ka hisaab sunao",
  "Mehta ji kab aaye the",
  "kya sujhav hain",
  "haan",
  "wapas karo",
  "chawal kitna hai aur Suresh ka 200 udhaar likho",
  "Sureshla don sho udhari lihi",
];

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

/** Hidden merchant demo diagnostics & runtime backup controls. */
export default function DevScreen() {
  const insets = useSafeAreaInsets();
  const {
    realtimeConnected,
    soundboxEnabled,
    setSoundboxEnabled,
    apiUrl,
    updateApiUrl,
  } = useApp();
  const { t } = useTranslation();

  const [urlDraft, setUrlDraft] = useState(apiUrl);
  const [urlNotice, setUrlNotice] = useState<string | null>(null);
  const [health, setHealth] = useState<unknown>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [input, setInput] = useState("{}");
  const [result, setResult] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState<string | null>(null);
  const [voiceOutput, setVoiceOutput] = useState<VoiceCommandResponse | { error: string } | null>(null);
  const [devSessionId, setDevSessionId] = useState<string | undefined>(undefined);

  const readHealth = async () => {
    setHealthBusy(true);
    try { setHealth(await api.health()); }
    catch (error) { setHealth({ error: error instanceof Error ? error.message : String(error) }); }
    finally { setHealthBusy(false); }
  };

  const runVoicePhrase = async (phrase: string) => {
    setVoiceBusy(phrase);
    try {
      const out = await api.voiceTextCommand(phrase, undefined, true, { sessionId: devSessionId });
      if (out.sessionId) setDevSessionId(out.sessionId);
      setVoiceOutput(out);
    } catch (error) {
      setVoiceOutput({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      setVoiceBusy(null);
    }
  };

  const run = async (id: string) => {
    const endpoint = diagnosticEndpoints.find((candidate) => candidate.id === id);
    if (!endpoint) return;
    const execute = async () => {
      setSelected(id);
      setRunning(true);
      try {
        const output = await runDiagnosticEndpoint(id, input);
        setResult(JSON.stringify(output, null, 2));
      } catch (error) {
        setResult(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }, null, 2));
      } finally { setRunning(false); }
    };
    if (endpoint.mutates) {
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
  }, [apiUrl]);

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScreenHeader variant="sub-screen-with-back" title={t.dev.title} subtitle={t.dev.subtitle} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {/* Runtime Demo Mode, Soundbox & API Base URL Controls (Persisted via AsyncStorage) */}
        <Card>
          <Text style={styles.label}>{t.dev.runtimeCardTitle}</Text>

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchTitle}>{t.dev.soundboxToggle}</Text>
              <Text style={styles.caption}>{t.dev.soundboxToggleSub}</Text>
            </View>
            <Switch
              value={soundboxEnabled}
              onValueChange={(next) => {
                hapticLight();
                setSoundboxEnabled(next);
              }}
              trackColor={{ false: COLORS.borderStrong, true: COLORS.primary }}
              thumbColor={COLORS.white}
              accessibilityLabel={t.dev.soundboxToggle}
            />
          </View>

          <View style={[styles.urlBlock, styles.rowBorder]}>
            <Text style={styles.label}>{t.dev.apiBaseUrlLabel}</Text>
            <TextInput
              value={urlDraft}
              onChangeText={(v) => {
                setUrlDraft(v);
                setUrlNotice(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="http://192.168.1.10:4000"
              style={styles.urlInput}
              accessibilityLabel={t.dev.apiBaseUrlLabel}
            />
            <View style={styles.urlBtnRow}>
              <PrimaryButton
                title={t.dev.saveUrlBtn}
                onPress={() => {
                  hapticSuccess();
                  updateApiUrl(urlDraft);
                  setUrlNotice(t.dev.urlSavedNote);
                }}
                style={{ flex: 1, width: "auto" }}
              />
              <SecondaryButton
                title={t.dev.resetUrlBtn}
                onPress={() => {
                  hapticLight();
                  updateApiUrl("");
                  setUrlDraft(API_BASE_URL);
                  setUrlNotice(t.dev.urlSavedNote);
                }}
                style={{ width: 110 }}
              />
            </View>
            {urlNotice && <Text style={styles.urlSaved}>{urlNotice}</Text>}
          </View>

          <View style={styles.row}>
            <Chip label={realtimeConnected ? t.dev.socketConnected : t.dev.socketOffline} tone={realtimeConnected ? "green" : "red"} />
          </View>
        </Card>

        <Card>
          <View style={styles.row}>
            <Text style={styles.heading}>/health</Text>
            <SecondaryButton title={healthBusy ? "Checking…" : "Check"} onPress={() => void readHealth()} disabled={healthBusy} style={styles.smallButton} />
          </View>
          <Text selectable style={styles.json}>{health === null ? "Tap Check to call /health" : JSON.stringify(health, null, 2)}</Text>
        </Card>

        {/* Test commands (25 samples) */}
        <Card>
          <View style={styles.row}>
            <Text style={styles.heading}>Test commands (25)</Text>
            {devSessionId && (
              <SecondaryButton
                title="Reset session"
                onPress={() => setDevSessionId(undefined)}
                style={styles.smallButton}
              />
            )}
          </View>
          <Text style={styles.caption}>Tap a sample command to call POST /voice/command (with session) and inspect actions & timings.</Text>
          <View style={styles.phrasesWrap}>
            {SMOKE_VOICE_PHRASES.map((phrase) => (
              <Pressable
                key={phrase}
                onPress={() => void runVoicePhrase(phrase)}
                disabled={voiceBusy !== null}
                style={[styles.phraseChip, voiceBusy === phrase && styles.phraseChipBusy]}
              >
                <Text style={styles.phraseChipText}>
                  {voiceBusy === phrase ? `⏳ ${phrase}` : phrase}
                </Text>
              </Pressable>
            ))}
          </View>
          {voiceOutput && (
            <View style={styles.voiceOutBox}>
              {"error" in voiceOutput ? (
                <Text style={styles.write}>{voiceOutput.error}</Text>
              ) : (
                <>
                  <Text style={styles.timingLine}>
                    {`total: ${voiceOutput.timings.totalMs}ms · llm: ${voiceOutput.timings.llmMs}ms · action: ${voiceOutput.timings.actionMs}ms · actions: ${voiceOutput.actions?.map((a) => `${a.type}:${a.status}`).join(", ")}`}
                  </Text>
                  <Text style={styles.caption}>
                    {`${voiceOutput.intent.intent} (${voiceOutput.intentSource}) → ${voiceOutput.replyText}`}
                  </Text>
                  <Text selectable style={styles.json}>
                    {JSON.stringify(voiceOutput, null, 2)}
                  </Text>
                </>
              )}
            </View>
          )}
        </Card>

        <Text style={styles.heading}>API endpoints</Text>
        <Text style={styles.caption}>Tap an endpoint to load a sample. Replace PASTE_ID with an ID from Khata, Proposals or Restock, then run it.</Text>
        <TextInput multiline value={input} onChangeText={setInput} style={styles.input} placeholder='{"amount": 50}' accessibilityLabel="Endpoint JSON input" autoCapitalize="none" />
        {selected && <SecondaryButton title={running ? "Running…" : `Run ${selected}`} disabled={running} onPress={() => void run(selected)} />}
        {diagnosticEndpoints.map((endpoint) => (
          <Pressable key={endpoint.id} onPress={() => { setSelected(endpoint.id); setInput(exampleInput(endpoint)); setResult(""); }} disabled={running} style={styles.endpoint} accessibilityRole="button">
            <Text style={styles.method}>{endpoint.method}</Text>
            <Text style={styles.endpointTitle}>{endpoint.label}</Text>
            {endpoint.mutates && <Text style={styles.write}>WRITE</Text>}
          </Pressable>
        ))}
        {selected && <Card><Text style={styles.heading}>{selected}</Text><Text selectable style={styles.json}>{result || "Tap Run after reviewing the sample input."}</Text></Card>}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.white },
  content: { padding: SPACING.md, paddingBottom: 36, gap: SPACING.md },
  label: { fontFamily: FONTS.semibold, color: COLORS.inkSecondary, fontSize: 12, letterSpacing: 0.7 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, paddingVertical: 10 },
  rowBorder: { borderTopWidth: 1, borderTopColor: COLORS.borderDefault },
  switchTitle: { fontFamily: FONTS.semibold, fontSize: 16, color: COLORS.inkPrimary },
  urlBlock: { paddingTop: 12, gap: 8 },
  urlInput: { minHeight: 46, borderWidth: 1, borderColor: COLORS.borderStrong, borderRadius: 10, paddingHorizontal: 12, fontFamily: FONTS.mono, fontSize: 14, color: COLORS.inkPrimary, backgroundColor: COLORS.canvasAlt },
  urlBtnRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  urlSaved: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.successInk },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACING.sm, marginTop: SPACING.sm },
  caption: { fontFamily: FONTS.regular, color: COLORS.inkSecondary, fontSize: 13, lineHeight: 19, marginTop: 2 },
  heading: { fontFamily: FONTS.bold, color: COLORS.inkPrimary, fontSize: 18, flex: 1 },
  smallButton: { width: 120 },
  phrasesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  phraseChip: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: COLORS.borderDefault, backgroundColor: COLORS.canvasAlt },
  phraseChipBusy: { borderColor: COLORS.primary, backgroundColor: COLORS.accentSoft },
  phraseChipText: { fontFamily: FONTS.medium, fontSize: 12, color: COLORS.inkPrimary },
  voiceOutBox: { marginTop: 12, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: COLORS.borderDefault, backgroundColor: COLORS.canvasAlt },
  timingLine: { fontFamily: FONTS.mono, fontSize: 12, color: COLORS.primary },
  json: { fontFamily: FONTS.mono, fontSize: 12, lineHeight: 18, color: COLORS.inkPrimary, marginTop: SPACING.sm },
  input: { minHeight: 74, borderColor: COLORS.borderStrong, borderWidth: 1, borderRadius: 12, padding: 12, fontFamily: FONTS.mono, fontSize: 14, color: COLORS.inkPrimary, backgroundColor: COLORS.white },
  endpoint: { flexDirection: "row", alignItems: "center", gap: SPACING.sm, minHeight: 48, borderColor: COLORS.borderDefault, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, backgroundColor: COLORS.white },
  method: { fontFamily: FONTS.bold, color: COLORS.primary, fontSize: 12, width: 42 },
  endpointTitle: { fontFamily: FONTS.medium, color: COLORS.inkPrimary, fontSize: 14, flex: 1 },
  write: { fontFamily: FONTS.bold, color: COLORS.warning, fontSize: 10 },
});
