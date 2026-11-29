# VyaparAI demo video: script (2:58)

Team **sudo rm -rf** · Paytm Build for India AI Hackathon, Track 1
Voiceover lines: see `video/voiceover.md`. Cue sheet for the recording agent: `video/cues.json`.

## Audio layers (they never overlap)

| Layer | Who | Sound |
| --- | --- | --- |
| **CMD** | Ramesh (the shopkeeper) speaking to the app | Hindi / Hinglish / Marathi, male voice |
| **APP** | VyaparAI's spoken reply (Sarvam `bulbul:v3`, speaker `ritu`) | Hindi / Marathi, female voice |
| **VO** | Narrator | English, calm, about 150 words/min |

While CMD or APP is playing, the VO is silent. Each CMD starts when the VO line before it **ends** (event-based, not
clock-based). Every CMD below is a phrase the rule parser already recognises, so it works even when Groq is rate-limited.

---

## Before recording

1. `npm run seed -- --reset` then `npm run demo:prepare -- --skip-smoke` (demo morning, 3 pending udhaar reminders, warm
   TTS, briefing audio, restock and loan score).
2. Run `npm run dev:api` (real Sarvam voice). Then `npm run mode -- paytm=mock whatsapp=mock` so payments and WhatsApp work
   without a phone in your hand. With the LLM live, **wait at least 15 s between voice commands** (Groq free tier). If unsure,
   use `llm=mock`: the rule parser gives the same replies.
3. **Dry run:** send every CMD once to `POST /voice/command` with `{ "text": "..." }`. Note what the screen shows. If a
   number differs from the VO (loan score, restock dates), change the VO line to match the screen.
4. Re-seed after the dry run (it saves khata entries).
5. Screen: phone mirrored with scrcpy, or an Android emulator at 1080×1920, placed on a 1920×1080 canvas with captions at
   the side.

---

## Scene 1 · Hook · 0:00 – 0:12

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 0:00 – 0:02 | — | — | Title card "VyaparAI" |
| 0:00 – 0:11 | VO | vo_01 | Fade to the Home tab. Text: "Voice-first AI copilot for kirana shops on Paytm" |

## Scene 2 · Home dashboard · 0:12 – 0:24

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 0:12 – 0:23 | VO | vo_02 | Slow zoom on **₹8,450 today, +12%**, then on the last payment **Priya Nair ₹340, 2 min ago** |

## Scene 3 · Voice khata in Hindi · 0:24 – 0:47

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 0:24 – 0:26 | VO | vo_03 | Agent opens the Speak tab, mic pulses |
| 0:26 – 0:29 | **CMD** | **cmd_01 "Suresh ka do sau udhaar likh do"** (सुरेश का दो सौ उधार लिख दो) | Recording, waveform. Caption: `🎙 Hindi` |
| 0:29 – 0:31 | — | silence (app thinking) | Loader |
| 0:31 – 0:36 | **APP** | Hindi draft reply | Draft card: **Suresh Patil · +₹200 · नया बाकी ₹650** |
| 0:36 – 0:40 | VO | vo_04 | Highlight the draft card |
| 0:40 – 0:42 | **CMD** | **cmd_02 "Haan, save karo"** (हाँ, सेव करो) | Mic |
| 0:42 – 0:44 | **APP** | Saved | ✓ Saved, Undo button |
| 0:44 – 0:47 | VO | vo_05 | Zoom on Undo (10 min) |

## Scene 4 · Marathi, and saying no · 0:47 – 1:04

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 0:47 – 0:49 | VO | vo_06 | Speak tab |
| 0:49 – 0:52 | **CMD** | **cmd_03 "Sureshla don sho udhari lihi"** (सुरेशला दोनशे उधारी लिही) | Mic. Caption: `🎙 Marathi` |
| 0:52 – 0:54 | — | silence | Loader |
| 0:54 – 0:59 | **APP** | "सुरेश च्या खात्यात दोनशे रुपये उधारी लिहू? नवीन बाकी आठशे पन्नास रुपये होईल।" | Marathi draft, ₹850 preview |
| 0:59 – 1:00 | **CMD** | **cmd_04 "Nako"** (नको) | Mic |
| 1:00 – 1:01 | **APP** | Cancelled | Draft disappears, Suresh stays ₹650 |
| 1:01 – 1:04 | VO | vo_07 | Caption: `Hindi · Hinglish · Marathi` |

## Scene 5 · "Paisa aaya kya?" · 1:04 – 1:20

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 1:04 – 1:08 | VO | vo_08 | Speak tab |
| 1:08 – 1:10 | **CMD** | **cmd_05 "Paanch sau aaya kya?"** (पाँच सौ आया क्या?) | Mic |
| 1:10 – 1:12 | — | silence | Loader |
| 1:12 – 1:15 | **APP** | **"Nahi aaya. Saaman mat dena."** | Red card: ₹500 not received |
| 1:15 – 1:20 | VO | vo_09 | Zoom on the red card |

## Scene 6 · Udhaar reminder → Paytm link → khata clears · 1:20 – 1:48

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 1:20 – 1:28 | VO | vo_10 | Suggestions tab: Deepak Tiwari ₹2,100, Sunita Devi ₹1,200, Mohanlal Yadav ₹3,450 |
| 1:28 | — | Tap **Approve** on Sunita Devi (₹1,200, 18 din) | "Sending in 20 s · Undo" |
| 1:28 – 1:36 | VO | vo_11 | Countdown, then "Sent" (cut the wait in editing) |
| 1:36 – 1:40 | — | Open the payment link, tap **Pay (Success)** | Paytm-style cashier, ₹1,200 |
| 1:40 – 1:48 | VO | vo_12 | Khata: Sunita Devi **₹0** updates live, proposal "done". Optional soft chime |

## Scene 7 · Regulars Radar · 1:48 – 2:05

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 1:48 – 1:51 | **CMD** | **cmd_06 "Kaun customer nahi aa raha?"** (कौन कस्टमर नहीं आ रहा?) | Speak tab, mic |
| 1:51 – 1:54 | **APP** | Short Hindi reply | App opens Regulars |
| 1:54 – 2:01 | VO | vo_13 | Mehta ji card: "Har 3 din aate the, 12 din se nahi aaye" |
| 2:01 – 2:05 | — | Tap **Send offer** | "₹10 off · code VYAPAR10 · sent" |

## Scene 8 · Festival restock · 2:05 – 2:22

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 2:05 – 2:09 | **CMD** | **cmd_07 "Kal ke liye kya mangwana hai?"** (कल के लिए क्या मंगवाना है?) | Mic |
| 2:09 – 2:12 | **APP** | Top items + order-by date | App opens Restock, Makar Sankranti banner |
| 2:12 – 2:20 | VO | vo_14 | Scroll til, moongfali, kite thread with boost badges |
| 2:20 – 2:22 | — | Tap **Propose order** → **Approve** | "Gupta Traders · WhatsApp queued" |

## Scene 9 · Evening briefing · 2:22 – 2:38

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 2:22 – 2:24 | VO | vo_15 | Night colour grade |
| 2:24 – 2:26 | **CMD** | **cmd_08 "Aaj ka hisaab sunao"** (आज का हिसाब सुनाओ) | Mic |
| 2:26 – 2:38 | **APP** | Hindi briefing audio (sales, change, top item, old dues, tomorrow's task) | Briefing screen. No VO. If longer than 12 s, fade out 2:36 – 2:38 |

## Scene 10 · Loan readiness · 2:38 – 2:49

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 2:38 – 2:49 | VO | vo_16 | Loan tab: gauge animates to **87 · Excellent**, indicative amount, what-if tip |

## Scene 11 · Close · 2:49 – 2:58

| Time | Layer | Content | Screen |
| --- | --- | --- | --- |
| 2:49 – 2:58 | VO | vo_17 | Montage (0.7 s each): draft card → red card → Approve tap → Undo → audit log. End card: **VyaparAI · team sudo rm -rf · Paytm Build for India** |

---

## How the agent keeps it in sync

**Pass 1: record the app and log events.**
1. Start the screen recording (scrcpy `--record` or the emulator recorder). That moment is `video_start` (t = 0).
2. Go through `video/cues.json` in order: wait for each step's `after` event, do the `action`, and write each event time
   to `events.json` (`cmd_start`, `reply_end:*`, `screen:*`, `tap:*`).
3. Getting a command into the app:
   - **Best:** Android emulator with its microphone set to a virtual audio cable (VB-CABLE on Windows). The agent taps
     the mic, plays `cmd_XX.wav` into the cable, and taps stop. The app really hears it through Sarvam STT.
   - **Fallback:** type the same line into the voice screen's text box, and add `cmd_XX.wav` over that moment in Pass 2.
     The app's reply audio is still real.
4. Leave a 3 s pause before each CMD (room for the VO) and at least 15 s between commands if the LLM is live. The dead time
   is cut in Pass 2.

**Pass 2: build the soundtrack from the log.**
1. Cut waiting time, keeping about 1.5 s of the loader so it looks honest.
2. Place each `vo_XX.wav` at its event from `events.json` (ffmpeg `adelay` per clip, then `amix`).
3. If a VO clip would run into the next `cmd_start`, add a freeze frame before the CMD. Don't cut the VO.
4. Mix: CMD and APP at 0 dB, VO at −2 dB, music at −24 dB, ducked under every voice.
5. Captions: Roman + Devanagari for every CMD, with the English meaning under it ("Write ₹200 credit for Suresh").

## If something goes wrong while recording

| Problem | Fix |
| --- | --- |
| Groq rate limit or slow | `npm run mode -- llm=mock` (the rule parser answers all 8 commands the same way) |
| STT mishears | Use the text-box fallback for that command and add the audio in editing |
| Briefing has no audio | `npm run mode -- voice=mock` (the app speaks the text on the device) |
| Numbers changed after a failed take | `npm run seed -- --reset`, run `demo:prepare -- --skip-smoke`, retake from Scene 3 |
