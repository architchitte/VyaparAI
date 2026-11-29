import { Redirect } from "expo-router";

// Old full-screen voice route: the voice agent now lives on Home.
export default function VoiceRoute() {
  return <Redirect href="/" />;
}
