# Masar — مسار | Learn English for Arabic Speakers

A free, open-source English-learning web app (PWA) built for Arabic speakers, covering levels A1–B2 — with an Arabic RTL interface, a personal study plan, and AI-powered practice.

**Live app:** https://masar-english-a2.ai.studio/

## Features
- 12 units and 60 lessons across levels A1–B2, each with flashcards, listening, reading, writing and speaking practice
- Placement test (12 questions) that suggests your level, changeable anytime
- Personal study plan (خطتي): daily checklist built from your real progress — reviews due, today's lesson, today's story, a coach session
- Daily Story (قصة اليوم): a new AI-generated short story every day at your level, with key vocabulary extraction, Arabic translation toggle and sentence-by-sentence audio
- AI Conversation Coach: role-play scenarios (IT job interview, help-desk call, small talk, restaurant, travel) with gentle corrections in Arabic
- Audio & YouTube transcription: turn a recording or a YouTube lesson into sentence-by-sentence study material
- Spaced-repetition review for everything you save to «محفوظاتي»
- Near-human Gemini TTS voices with on-device audio caching, plus automatic retry and model fallback when the AI service is busy
- Bring your own free Gemini API key — each user adds their own key (stored only in their browser) to unlock AI features and Gemini voice

## Tech stack
React + TypeScript + Vite, an Express server (server.ts) for the YouTube caption/playlist relay, client-side Google Gemini API (BYOK), Firebase Auth/Firestore cloud sync, localStorage/IndexedDB for on-device data, installable as a PWA.

## Run locally
1. `npm install`
2. `npm run dev`
3. Open the app and add your own free Google AI Studio Gemini API key in Settings (stored only in your browser) to enable AI features.

## License
MIT — see [LICENSE](LICENSE).

---
Built by Amr Ahmed (IT Specialist, Cairo, Egypt) as a solo open-source project to help Arabic speakers — especially Egyptians preparing for IT jobs and interviews — learn English for free.
