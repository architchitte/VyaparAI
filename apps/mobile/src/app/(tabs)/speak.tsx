import { Redirect } from "expo-router";

// Placeholder route for the center Speak button; the tab bar starts listening on Home instead.
export default function SpeakRoute() {
  return <Redirect href="/" />;
}
