/** STUB for the evening voice briefing (feature 6). Replace the bodies, keep contracts/briefing.ts. */
import type { BriefingAudioResponse, BriefingResponse } from "../../contracts/briefing";
import { istDateDaysAgo } from "./util";

// 0.3 s of silence (MP3, 16 kHz mono). The real version returns Sarvam TTS of `text`.
const SILENT_MP3_BASE64 =
  "SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYwLjE2LjEwMAAAAAAAAAAAAAAA//NYwAAAAAAAAAAAAEluZm8AAAAPAAAACwAAAkAAYGBgYGBgYGBgcHBwcHBwcHBwgICAgICAgICAkJCQkJCQkJCQoKCgoKCgoKCgsLCwsLCwsLCwwMDAwMDAwMDA0NDQ0NDQ0NDQ4ODg4ODg4ODg8PDw8PDw8PDw////////////AAAAAExhdmM2MC4zMQAAAAAAAAAAAAAAACQDwAAAAAAAAAJAxO40NAAAAAAAAAAAAAAA//MYxAAAAANIAAAAAExBTUUzLjEwMFVVVVVVVVVVVVVVVVVV//MYxBcAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxC4AAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxEUAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxFwAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxHMAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxIoAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxKEAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxLgAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxM8AAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MYxOYAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV";

export function stubBriefing(): BriefingResponse {
  return {
    date: istDateDaysAgo(0),
    text:
      "नमस्ते रमेश जी। आज की बिक्री 8,450 रुपये रही, पिछले हफ़्ते इसी दिन से 12 प्रतिशत ज़्यादा। " +
      "कुल उधार 14,050 रुपये बाकी है, इस महीने 6,800 रुपये वापस आए। " +
      "Mehta ji 12 दिन से नहीं आए। संक्रांति के लिए तिल और गुड़ कम है, कल Gupta Traders को ऑर्डर दें।",
    points: [
      { icon: "sales", labelHi: "आज की बिक्री", labelEn: "Today's sales", value: "₹8,450 · +12%" },
      { icon: "udhaar", labelHi: "कुल उधार", labelEn: "Udhaar due", value: "₹14,050" },
      { icon: "recovered", labelHi: "इस महीने वसूली", labelEn: "Recovered this month", value: "₹6,800" },
      { icon: "regulars", labelHi: "नहीं आए ग्राहक", labelEn: "Regulars missing", value: "5 · Mehta ji" },
      { icon: "stock", labelHi: "कम स्टॉक", labelEn: "Low stock", value: "तिल 3 kg · गुड़ 5 kg" },
    ],
    tomorrowAction: {
      textHi: "संक्रांति के लिए तिल, गुड़ और मूंगफली का ऑर्डर दें",
      textEn: "Order til, gud and peanuts for Sankranti",
      navigateTo: "restock",
    },
    audioAvailable: true,
  };
}

export function stubBriefingAudio(): BriefingAudioResponse {
  return { audioBase64: SILENT_MP3_BASE64, mimeType: "audio/mpeg" };
}
