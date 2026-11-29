# VyaparAI demo video: voiceover

Scenes and timings: see `video/script.md`. Cue sheet: `video/cues.json`.

## How to record

- **Narrator:** English, calm and warm, about 150 words/min. Say Indian words the Indian way (kirana, khata, udhaar,
  Mehta ji, Makar Sankranti, til, moongfali).
- Record **each line as its own file** (`vo_01.wav` … `vo_17.wav`), 48 kHz mono, 0.3 s of silence at both ends. Separate
  files are what keep it in sync: each one is placed on its own event in the recording.
- If a clip runs longer than its length below, re-record it faster. Don't change the words.
- Numbers: say what the screen shows. If the dry run shows a different loan score, change vo_16.

## Narrator lines (VO)

| File | Time | Starts after event | Line | Length |
| --- | --- | --- | --- | --- |
| vo_01 | 0:00 | `video_start` | India runs on its kirana shops. But a shopkeeper at a busy counter has no time to type. Meet VyaparAI, a voice-first AI copilot for Paytm merchants. | 11 s |
| vo_02 | 0:12 | `home_visible` | This is Ramesh Sharma's shop in Mumbai. Eight thousand four hundred and fifty rupees today, twelve percent up on last week, and every Paytm payment shows up live. | 11 s |
| vo_03 | 0:24 | `speak_tab_open` | He doesn't type. He just speaks. | 2 s |
| vo_04 | 0:36 | `reply_end:khata_hi` | It caught the name, the amount and the new balance. But nothing is saved until he says yes. | 4.5 s |
| vo_05 | 0:44 | `reply_end:save_hi` | Saved. And he can undo it for ten minutes. | 2.5 s |
| vo_06 | 0:47 | `vo_05_end + 0.5 s` | Now in Marathi. | 1.5 s |
| vo_07 | 1:01 | `reply_end:cancel_mr` | It answers in his language, and "no" really means no. | 3 s |
| vo_08 | 1:04 | `vo_07_end + 0.5 s` | A customer flashes a payment screenshot. Real or fake? | 3.5 s |
| vo_09 | 1:15 | `reply_end:paycheck` | It checks the real Paytm payments in about two seconds. A fake screenshot doesn't fool it. | 4.5 s |
| vo_10 | 1:20 | `suggestions_open` | Every morning the AI finds old dues. It only proposes. Ramesh decides. | 5 s |
| vo_11 | 1:28 | `tap:approve_sunita` | One tap queues a polite WhatsApp reminder with a Paytm payment link, with twenty seconds to undo before it leaves. | 7 s |
| vo_12 | 1:40 | `khata_zero:sunita` | When Sunita pays, the Paytm webhook is verified and her khata clears by itself. | 5 s |
| vo_13 | 1:54 | `screen:regulars` | Mehta ji came every three days. For twelve days, nothing. VyaparAI suggests a ten-rupee win-back offer. | 6.5 s |
| vo_14 | 2:12 | `screen:restock` | Makar Sankranti is coming. It learned last year's rush for til, moongfali and kite thread, and drafts the supplier order in pack sizes. | 8 s |
| vo_15 | 2:22 | `tap:approve_restock + 0.5 s` | At night, he just listens. | 2 s |
| vo_16 | 2:38 | `screen:loan` | His own Paytm cash flow builds a loan readiness score. Eighty-seven, Excellent. It uses only shop data, never name, gender, religion or location. | 10 s |
| vo_17 | 2:49 | `montage_start` | AI proposes. The shopkeeper approves. Everything is logged, and everything can be undone. VyaparAI, a copilot for every kirana. | 8 s |

Total narration ≈ 95 s. The rest of the 2:58 is the voice commands, the app's replies, and taps.

## Full narration (read-through copy)

> India runs on its kirana shops. But a shopkeeper at a busy counter has no time to type. Meet VyaparAI, a voice-first
> AI copilot for Paytm merchants.
>
> This is Ramesh Sharma's shop in Mumbai. Eight thousand four hundred and fifty rupees today, twelve percent up on last
> week, and every Paytm payment shows up live.
>
> He doesn't type. He just speaks.
> *[Ramesh: "Suresh ka do sau udhaar likh do."]*
> It caught the name, the amount and the new balance. But nothing is saved until he says yes.
> *[Ramesh: "Haan, save karo."]*
> Saved. And he can undo it for ten minutes.
>
> Now in Marathi.
> *[Ramesh: "Sureshla don sho udhari lihi." … "Nako."]*
> It answers in his language, and "no" really means no.
>
> A customer flashes a payment screenshot. Real or fake?
> *[Ramesh: "Paanch sau aaya kya?" App: "Nahi aaya. Saaman mat dena."]*
> It checks the real Paytm payments in about two seconds. A fake screenshot doesn't fool it.
>
> Every morning the AI finds old dues. It only proposes. Ramesh decides.
> One tap queues a polite WhatsApp reminder with a Paytm payment link, with twenty seconds to undo before it leaves.
> When Sunita pays, the Paytm webhook is verified and her khata clears by itself.
>
> *[Ramesh: "Kaun customer nahi aa raha?"]*
> Mehta ji came every three days. For twelve days, nothing. VyaparAI suggests a ten-rupee win-back offer.
>
> *[Ramesh: "Kal ke liye kya mangwana hai?"]*
> Makar Sankranti is coming. It learned last year's rush for til, moongfali and kite thread, and drafts the supplier
> order in pack sizes.
>
> At night, he just listens.
> *[Ramesh: "Aaj ka hisaab sunao." The Hindi briefing plays.]*
>
> His own Paytm cash flow builds a loan readiness score. Eighty-seven, Excellent. It uses only shop data, never name,
> gender, religion or location.
>
> AI proposes. The shopkeeper approves. Everything is logged, and everything can be undone. VyaparAI, a copilot for every
> kirana.

## Ramesh's voice commands (CMD)

These are spoken *to the app*, so record them as separate clips (`cmd_01.wav` … `cmd_08.wav`). Use a male voice, natural
shop-counter tone, each under 3 s. Sarvam TTS with a male speaker works, or a team member can record them.

| File | Language | Say (Roman) | Devanagari | English caption |
| --- | --- | --- | --- | --- |
| cmd_01 | Hinglish | Suresh ka do sau udhaar likh do | सुरेश का दो सौ उधार लिख दो | Write ₹200 credit for Suresh |
| cmd_02 | Hindi | Haan, save karo | हाँ, सेव करो | Yes, save it |
| cmd_03 | Marathi | Sureshla don sho udhari lihi | सुरेशला दोनशे उधारी लिही | Write ₹200 credit for Suresh |
| cmd_04 | Marathi | Nako | नको | No |
| cmd_05 | Hinglish | Paanch sau aaya kya? | पाँच सौ आया क्या? | Did ₹500 come in? |
| cmd_06 | Hinglish | Kaun customer nahi aa raha? | कौन कस्टमर नहीं आ रहा? | Which customers stopped coming? |
| cmd_07 | Hinglish | Kal ke liye kya mangwana hai? | कल के लिए क्या मंगवाना है? | What should I order? |
| cmd_08 | Hinglish | Aaj ka hisaab sunao | आज का हिसाब सुनाओ | Tell me today's summary |

## Mix

CMD and the app's replies at 0 dB, narration at −2 dB, music at −24 dB and ducked under every voice. The narration
never plays over a CMD or an app reply.
