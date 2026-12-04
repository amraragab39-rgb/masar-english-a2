import { CEFRLevel, CoachScenarioId, GeminiTtsVoice } from '../types/learning';
import { normalizeCefrLevel } from './levelSettings';

export const USER_GEMINI_KEY_STORAGE = 'masar_user_gemini_api_key_v1';

const CLIENT_MODEL_FALLBACK_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
  'gemini-4-hydrogen',
];

const CLIENT_PREFERRED_TTS_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-3.5-flash-lite-tts',
  'gemini-3.5-flash-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-2.5-pro-preview-tts',
];

const CLIENT_MAX_ATTEMPTS_PER_MODEL = 3;
const CLIENT_RETRY_BACKOFF_MS = [2000, 5000, 10000] as const;

let verifiedClientModel: string | null = null;
let cachedClientGeneralModels: {
  keyFingerprint: string;
  models: string[];
  fetchedAt: number;
} | null = null;
const excludedClientGeneralModels = new Set<string>();
let cachedClientTtsModels: { keyFingerprint: string; models: string[]; fetchedAt: number } | null =
  null;
const excludedClientTtsModels = new Set<string>();

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function getUserGeminiApiKey(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(USER_GEMINI_KEY_STORAGE)?.trim();
    return raw ? raw : null;
  } catch {
    return null;
  }
}

export function saveUserGeminiApiKey(key: string): string {
  const cleaned = key.trim();
  if (typeof window !== 'undefined') {
    try {
      if (cleaned) {
        window.localStorage.setItem(USER_GEMINI_KEY_STORAGE, cleaned);
      } else {
        window.localStorage.removeItem(USER_GEMINI_KEY_STORAGE);
      }
    } catch {
      // Ignore storage errors gracefully
    }
  }
  verifiedClientModel = null;
  cachedClientGeneralModels = null;
  excludedClientGeneralModels.clear();
  cachedClientTtsModels = null;
  excludedClientTtsModels.clear();
  return cleaned;
}

export function removeUserGeminiApiKey(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(USER_GEMINI_KEY_STORAGE);
    } catch {
      // Ignore storage errors gracefully
    }
  }
  verifiedClientModel = null;
  cachedClientGeneralModels = null;
  excludedClientGeneralModels.clear();
  cachedClientTtsModels = null;
  excludedClientTtsModels.clear();
}

export function maskApiKey(key: string): string {
  const cleaned = key.trim();
  if (cleaned.length <= 8) return '••••••••';
  return `${cleaned.slice(0, 6)}••••••${cleaned.slice(-4)}`;
}

function stripJsonCodeFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function isModelUnavailableError(message: string): boolean {
  return /404|NOT_FOUND|no longer available|not found|is not supported for generateContent|deprecated/i.test(
    message
  );
}

function isRetryableOverloadError(status: number, message: string, grpcStatus?: string): boolean {
  if (status === 429 || status === 503 || status === 504) return true;
  if (
    grpcStatus === 'UNAVAILABLE' ||
    grpcStatus === 'DEADLINE_EXCEEDED' ||
    grpcStatus === 'RESOURCE_EXHAUSTED'
  ) {
    return true;
  }
  return /high demand|overloaded|UNAVAILABLE|DEADLINE_EXCEEDED|temporarily unavailable|RESOURCE_EXHAUSTED|spikes in demand/i.test(
    message
  );
}

function extractSuggestedModel(message: string): string | null {
  const match = message.match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
  const candidate = match?.[1]?.trim();
  if (!candidate || /^gemini-(?:1\.|2\.0|2\.5|pro(?:-|$))/i.test(candidate)) {
    return null;
  }
  return candidate;
}

function normalizeMimeType(rawMime: string): string {
  const base = rawMime.split(';')[0].trim().toLowerCase();
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base || 'audio/mpeg';
}

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatClientGeminiError(rawMessage: string, status: number): string {
  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(rawMessage)) {
    return 'مفتاح Gemini API الخاص بك غير صالح. تحقق من نسخه بشكل صحيح في صفحة الإعدادات.';
  }
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMessage)) {
    return 'رفض خادم Google Gemini مفتاحك الخاص (تحقق من صلاحية المفتاح في الإعدادات).';
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) {
    return 'تم تجاوز حصة الاستخدام المؤقتة لمفتاحك الخاص في Google Gemini رغم إعادة المحاولة تلقائياً. انتظر لحظة وحاول مجدداً.';
  }
  if (
    status === 503 ||
    status === 504 ||
    /high demand|overloaded|UNAVAILABLE|DEADLINE_EXCEEDED/i.test(rawMessage)
  ) {
    return 'خوادم Google Gemini تشهد ضغطاً مؤقتاً مرتفعاً حالياً رغم إعادة المحاولة تلقائياً. يرجى المحاولة بعد لحظات.';
  }
  return `تعذّر الاتصال بـ Google Gemini بمفتاحك الخاص: ${rawMessage}`;
}

function isBlockedClientGeneralModel(rawId: string): boolean {
  const id = rawId.trim().replace(/^models\//i, '').toLowerCase();
  if (!id.startsWith('gemini-')) return true;
  if (
    /^gemini-1\./.test(id) ||
    /^gemini-2\.0/.test(id) ||
    /^gemini-2\.5/.test(id) ||
    /^gemini-pro(?:-|$)/.test(id) ||
    /^gemini-ultra/.test(id)
  ) {
    return true;
  }
  if (
    /(?:image|imagen|tts|live|transcribe|translate|embedding|veo|lyria|genie|decision|omni|robotics|computer-use|customtools|deep-research|aqa|vision|audio-dialog|thinking-exp)/.test(
      id
    )
  ) {
    return true;
  }
  if (/^gemini-4-(?:neon|carbon|argon)/.test(id) || /^gemini-3(?:\.\d+)?-pro/.test(id)) {
    return true;
  }
  return false;
}

async function getVerifiedClientGeneralModels(apiKey: string): Promise<string[]> {
  const keyFingerprint = `${apiKey.slice(0, 6)}:${apiKey.slice(-4)}:${apiKey.length}`;
  const now = Date.now();
  if (
    cachedClientGeneralModels &&
    cachedClientGeneralModels.keyFingerprint === keyFingerprint &&
    now - cachedClientGeneralModels.fetchedAt < 15 * 60 * 1000
  ) {
    const valid = cachedClientGeneralModels.models.filter(
      (m) => !excludedClientGeneralModels.has(m)
    );
    if (valid.length > 0) return valid;
  }

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      {
        headers: { 'x-goog-api-key': apiKey },
      }
    );

    if (res.status === 400 || res.status === 401 || res.status === 403) {
      const errData = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      const msg = errData?.error?.message || `HTTP ${res.status}`;
      throw new Error(formatClientGeminiError(msg, res.status));
    }

    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const available = new Set<string>();
      for (const entry of data.models ?? []) {
        if (!entry?.name) continue;
        const methods = Array.isArray(entry.supportedGenerationMethods)
          ? entry.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) continue;
        const id = entry.name.trim().replace(/^models\//i, '');
        if (isBlockedClientGeneralModel(id)) continue;
        if (excludedClientGeneralModels.has(id)) continue;
        available.add(id);
      }

      const ordered: string[] = [];
      for (const preferred of CLIENT_MODEL_FALLBACK_CHAIN) {
        if (available.has(preferred) && !ordered.includes(preferred)) {
          ordered.push(preferred);
        }
      }
      const extras = Array.from(available)
        .filter((id) => !ordered.includes(id) && /(?:flash|lite|hydrogen)/i.test(id))
        .sort((a, b) => b.localeCompare(a));
      for (const extra of extras) {
        if (ordered.length >= 5) break;
        ordered.push(extra);
      }

      if (ordered.length > 0) {
        cachedClientGeneralModels = { keyFingerprint, models: ordered, fetchedAt: now };
        return ordered;
      }
    }
  } catch (err) {
    // Re-throw clear auth/invalid-key errors immediately so user gets instant Google feedback
    if (err instanceof Error && /مفتاح|رفض خادم/i.test(err.message)) {
      throw err;
    }
  }

  return CLIENT_MODEL_FALLBACK_CHAIN.filter((m) => !excludedClientGeneralModels.has(m));
}

async function generateWithUserKey(
  apiKey: string,
  payloadBuilder: (model: string) => Record<string, unknown>,
  options?: { onRetryStatus?: (messageAr: string) => void }
): Promise<{ text: string; model: string }> {
  const verifiedList = await getVerifiedClientGeneralModels(apiKey);
  const queue: string[] = [];
  if (verifiedClientModel && !excludedClientGeneralModels.has(verifiedClientModel)) {
    queue.push(verifiedClientModel);
  }
  for (const candidate of verifiedList) {
    if (!queue.includes(candidate)) {
      queue.push(candidate);
    }
  }
  if (queue.length === 0) {
    queue.push(...CLIENT_MODEL_FALLBACK_CHAIN);
  }

  const tried = new Set<string>();
  let lastError: Error | null = null;

  while (queue.length > 0) {
    const model = queue.shift()!;
    if (tried.has(model)) continue;
    tried.add(model);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = payloadBuilder(model);

    for (let attempt = 1; attempt <= CLIENT_MAX_ATTEMPTS_PER_MODEL; attempt += 1) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
        });
      } catch {
        throw new Error('تعذّر الاتصال بخادم Google Gemini. تحقق من اتصالك بالإنترنت.');
      }

      const data = (await res.json().catch(() => null)) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
        error?: { message?: string; status?: string; code?: number };
      } | null;

      if (!res.ok) {
        const msg = data?.error?.message || `HTTP ${res.status}`;
        const grpcStatus = data?.error?.status;

        // Fail fast on auth / invalid key / bad request errors
        if (
          res.status === 401 ||
          res.status === 403 ||
          (res.status === 400 && !/audio.*not supported|modality.*not supported/i.test(msg))
        ) {
          throw new Error(formatClientGeminiError(msg, res.status));
        }

        if (verifiedClientModel === model && isModelUnavailableError(msg)) {
          verifiedClientModel = null;
        }

        if (
          isModelUnavailableError(msg) ||
          (res.status === 400 && /audio.*not supported|modality.*not supported/i.test(msg))
        ) {
          excludedClientGeneralModels.add(model);
          const suggested = extractSuggestedModel(msg);
          if (suggested && !tried.has(suggested) && !queue.includes(suggested)) {
            queue.unshift(suggested);
          }
          lastError = new Error(formatClientGeminiError(msg, res.status));
          break;
        }

        if (isRetryableOverloadError(res.status, msg, grpcStatus)) {
          lastError = new Error(formatClientGeminiError(msg, res.status));
          if (attempt < CLIENT_MAX_ATTEMPTS_PER_MODEL) {
            options?.onRetryStatus?.('الخادم مضغوط، بنعيد المحاولة تلقائيًا... يرجى الانتظار لحظات.');
            await sleepMs(CLIENT_RETRY_BACKOFF_MS[attempt - 1]);
            continue;
          }
          if (queue.some((m) => !tried.has(m))) {
            options?.onRetryStatus?.(
              'ما زال الخادم مضغوطاً، نجرّب نموذجاً بديلاً تلقائياً...'
            );
            await sleepMs(res.status === 429 ? CLIENT_RETRY_BACKOFF_MS[2] : 2000);
          }
          break;
        }

        throw new Error(formatClientGeminiError(msg, res.status));
      }

      const text = (data?.candidates?.[0]?.content?.parts ?? [])
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim();

      verifiedClientModel = model;
      return { text, model };
    }
  }

  throw lastError ?? new Error('تعذّر إيجاد نموذج متاح لمفتاح Gemini API الخاص بك.');
}

// ==================== 1. CONVERSATION COACH CHAT ====================

const CLIENT_COACH_SCENARIOS: Record<
  CoachScenarioId,
  { titleEn: string; aiRole: string; learnerRole: string; instructions: string }
> = {
  'it-interview': {
    titleEn: 'Job interview for an IT position',
    aiRole: 'Friendly IT Hiring Manager interviewing a candidate',
    learnerRole: 'Job candidate applying for an IT Support / Junior IT Specialist position',
    instructions:
      'Conduct a realistic, supportive job interview for an IT support/helpdesk role. Ask about their experience, daily IT work (routers, networks, servers, printers, VPN, user tickets), troubleshooting habits, teamwork, and goals.',
  },
  'helpdesk-call': {
    titleEn: 'Help Desk call with a customer',
    aiRole: 'Polite office employee calling IT Help Desk about a technical problem',
    learnerRole: 'IT Help Desk technician helping solve the technical issue',
    instructions:
      'You are an office worker calling IT Help Desk because your laptop cannot connect to the office Wi-Fi/VPN (or your password/printer stopped working) before an upcoming meeting. React naturally to the technician’s troubleshooting steps and ask one simple follow-up question.',
  },
  'small-talk': {
    titleEn: 'Introducing yourself & small talk',
    aiRole: 'Friendly new colleague chatting in the office coffee area',
    learnerRole: 'Colleague introducing themselves and making light small talk',
    instructions:
      'Have a warm, everyday conversation introducing yourself, asking about their role, daily routine, hobbies, favorite coffee/food, or weekend plans.',
  },
  restaurant: {
    titleEn: 'At a restaurant',
    aiRole: 'Polite, welcoming restaurant waiter',
    learnerRole: 'Customer dining at a restaurant',
    instructions:
      'Greet the guest, help them choose drinks and main dishes, respond naturally to dietary questions or recommendations, check how the food is, and help with the bill when ready.',
  },
  'travel-directions': {
    titleEn: 'Travel & asking directions',
    aiRole: 'Helpful local passerby in a city center',
    learnerRole: 'Traveler asking for directions and transport advice',
    instructions:
      'You are a friendly local person on the street. Give clear, simple directions (go straight, turn left/right, near the station/hotel, walking time, bus/metro tips) and ask one brief helpful question.',
  },
};

function getClientCefrProfile(level: CEFRLevel): {
  learnerDesc: string;
  replyStyle: string;
  correctionStyle: string;
  autofillExampleStyle: string;
} {
  switch (level) {
    case 'A1':
      return {
        learnerDesc: 'an Arabic-speaking beginner learner (CEFR A1)',
        replyStyle:
          'Use CEFR A1 English ONLY: very short, simple sentences (5–10 words), high-frequency basic words, present simple and basic questions. Avoid idioms or complex clauses.',
        correctionStyle:
          'Write a very simple, clear CEFR A1 corrected sentence in `correctedEnglish`, focusing only on essential mistakes (basic word order, verb "be"/"have", core verbs, pronouns).',
        autofillExampleStyle:
          'ONE very short, simple CEFR A1-level English example sentence (6–10 words, basic everyday vocabulary) that clearly uses this word or phrase.',
      };
    case 'B1':
      return {
        learnerDesc: 'an Arabic-speaking intermediate learner (CEFR B1)',
        replyStyle:
          'Use natural CEFR B1 English: connected everyday and workplace sentences, common phrasal verbs, clear opinions, conditionals, and present perfect where natural. Keep replies concise (1–3 sentences).',
        correctionStyle:
          'Write a natural, smooth CEFR B1 corrected sentence in `correctedEnglish`, correcting grammar mistakes and unnatural wording while suggesting natural everyday phrasing.',
        autofillExampleStyle:
          'ONE natural, clear CEFR B1-level English example sentence (10–16 words, practical work or daily life context) that clearly uses this word or phrase.',
      };
    case 'B2':
      return {
        learnerDesc: 'an Arabic-speaking upper-intermediate learner (CEFR B2)',
        replyStyle:
          'Use fluent, natural CEFR B2 English: rich professional and conversational vocabulary, natural collocations, diplomatic phrasing, and varied sentence structures. Keep replies crisp (2–3 sentences).',
        correctionStyle:
          'Write a polished, idiomatic CEFR B2 corrected sentence in `correctedEnglish`, addressing grammar, register, precision, and natural collocations with a concise Arabic tip.',
        autofillExampleStyle:
          'ONE polished, natural CEFR B2-level English example sentence (rich professional or real-world context with natural collocations) that clearly demonstrates this word or phrase.',
      };
    case 'A2':
    default:
      return {
        learnerDesc: 'an Arabic-speaking elementary learner (CEFR A2)',
        replyStyle:
          'Use CEFR A2 English ONLY: short clear sentences, common everyday words, simple past/future and straightforward grammar.',
        correctionStyle:
          'Write a natural, clear CEFR A2 corrected sentence in `correctedEnglish`, keeping the structure practical and easy to remember.',
        autofillExampleStyle:
          'ONE simple, natural CEFR A2-level English example sentence that clearly uses this word or phrase.',
      };
  }
}

export async function callUserGeminiCoachChat(
  apiKey: string,
  params: {
    scenarioId: CoachScenarioId;
    mode: 'start' | 'reply';
    userMessage?: string;
    level?: CEFRLevel;
    history: Array<{ role: 'assistant' | 'user'; text: string }>;
  },
  onRetryStatus?: (messageAr: string) => void
): Promise<{
  replySentences: Array<{ english: string; arabic: string }>;
  replyText: string;
  correction: {
    hasMistake: boolean;
    correctedEnglish: string;
    correctedArabic: string;
    explanationAr: string;
  };
  model: string;
}> {
  const scenario = CLIENT_COACH_SCENARIOS[params.scenarioId];
  const learnerLevel = normalizeCefrLevel(params.level);
  const cefrProfile = getClientCefrProfile(learnerLevel);

  const systemInstruction = [
    `You are an English Conversation Coach helping ${cefrProfile.learnerDesc}.`,
    `Target CEFR Level: ${learnerLevel}`,
    `Scenario: ${scenario.titleEn}`,
    `Your role: ${scenario.aiRole}`,
    `Learner role: ${scenario.learnerRole}`,
    `Role-play direction: ${scenario.instructions}`,
    '',
    'STRICT RULES FOR YOUR ROLE-PLAY REPLY (`replySentences`):',
    '1. Stay 100% in character. Keep the conversation flowing naturally.',
    `2. ${cefrProfile.replyStyle}`,
    '3. Return 1 to 3 sentences in `replySentences`. Each array item MUST contain exactly ONE complete English sentence in `english` and its clear, natural Arabic translation in `arabic`.',
    '4. Ask ONLY ONE question per turn (at the end of your reply). Never ask multiple questions in the same reply.',
    '5. NEVER put grammar corrections or teaching meta-talk inside `replySentences`. Put corrections strictly inside `correction`.',
    '',
    'STRICT RULES FOR GENTLE CORRECTION (`correction`):',
    '- If this is the opening turn (`start`), set `hasMistake` to false and all strings to "".',
    '- Otherwise, inspect ONLY the learner’s latest English message for real grammar, verb tense, preposition, article, spelling, or unnatural phrasing mistakes appropriate for this level.',
    '- Ignore trivial punctuation or capitalization differences if the English itself is already correct.',
    `- If there IS a mistake: set \`hasMistake\` to true, ${cefrProfile.correctionStyle} Write its natural Arabic translation in \`correctedArabic\`, and write a brief, gentle, encouraging explanation in Arabic (1 short sentence) in \`explanationAr\`.`,
    '- If the learner’s message is already correct and natural: set `hasMistake` to false and set `correctedEnglish`, `correctedArabic`, and `explanationAr` to "".',
  ].join('\n');

  const safeHistory = params.history.slice(-16);
  const transcriptLines = safeHistory.map(
    (m) => `${m.role === 'assistant' ? 'AI' : 'Learner'}: ${m.text.trim()}`
  );
  const userMsg = (params.userMessage ?? '').trim();

  const promptText =
    params.mode === 'start'
      ? `Start the role-play now at CEFR ${learnerLevel} level with a warm, realistic opening (1 greeting/context sentence + 1 first question, 2 sentences total). Return valid JSON.`
      : [
          transcriptLines.length > 0
            ? `Conversation so far:\n${transcriptLines.join('\n')}`
            : 'Conversation so far: (just started)',
          `Learner's latest reply: ${userMsg}`,
          '',
          `Evaluate the learner’s latest reply for \`correction\` at CEFR ${learnerLevel} level, then continue the role-play naturally in \`replySentences\` at CEFR ${learnerLevel} level with ONE follow-up question. Return valid JSON.`,
        ].join('\n');

  const { text, model } = await generateWithUserKey(
    apiKey,
    () => ({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            replySentences: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  english: { type: 'STRING' },
                  arabic: { type: 'STRING' },
                },
                required: ['english', 'arabic'],
              },
            },
            correction: {
              type: 'OBJECT',
              properties: {
                hasMistake: { type: 'BOOLEAN' },
                correctedEnglish: { type: 'STRING' },
                correctedArabic: { type: 'STRING' },
                explanationAr: { type: 'STRING' },
              },
              required: ['hasMistake', 'correctedEnglish', 'correctedArabic', 'explanationAr'],
            },
          },
          required: ['replySentences', 'correction'],
        },
      },
    }),
    { onRetryStatus }
  );

  const parsed = JSON.parse(stripJsonCodeFences(text)) as {
    replySentences?: Array<{ english?: string; arabic?: string }>;
    correction?: {
      hasMistake?: boolean;
      correctedEnglish?: string;
      correctedArabic?: string;
      explanationAr?: string;
    };
  };

  const cleanedSentences = (parsed?.replySentences ?? [])
    .map((s) => ({
      english: typeof s?.english === 'string' ? s.english.trim() : '',
      arabic: typeof s?.arabic === 'string' ? s.arabic.trim() : '',
    }))
    .filter((s) => s.english.length > 0);

  if (cleanedSentences.length === 0) {
    throw new Error('لم يصل رد واضح من مدرب المحادثة. جرّب إعادة الإرسال.');
  }

  let correctionOut = {
    hasMistake: false,
    correctedEnglish: '',
    correctedArabic: '',
    explanationAr: '',
  };

  if (params.mode === 'reply' && parsed?.correction?.hasMistake) {
    const correctedEnglish = (parsed.correction.correctedEnglish ?? '').trim();
    const correctedArabic = (parsed.correction.correctedArabic ?? '').trim();
    const explanationAr = (parsed.correction.explanationAr ?? '').trim();

    if (
      correctedEnglish.length > 0 &&
      normalizeForComparison(correctedEnglish) !== normalizeForComparison(userMsg)
    ) {
      correctionOut = {
        hasMistake: true,
        correctedEnglish,
        correctedArabic,
        explanationAr,
      };
    }
  }

  return {
    replySentences: cleanedSentences,
    replyText: cleanedSentences.map((s) => s.english).join(' '),
    correction: correctionOut,
    model,
  };
}

// ==================== 2. AUDIO TRANSCRIPTION ====================

export async function callUserGeminiTranscribeAudio(
  apiKey: string,
  params: { audioBase64: string; mimeType: string },
  onRetryStatus?: (messageAr: string) => void
): Promise<{
  sentences: Array<{ english: string; arabic: string }>;
  transcript: string;
  model: string;
}> {
  const mime = normalizeMimeType(params.mimeType);
  const instruction = [
    'Listen carefully to the English speech in this audio clip.',
    '1. Transcribe ALL spoken English accurately with proper punctuation and capitalization.',
    '2. Split the transcript into clean, readable individual English sentences.',
    '3. For each sentence, provide a clear, natural Modern Standard Arabic translation suitable for an A2 English learner.',
    'Return ONLY valid JSON matching the requested schema.',
  ].join('\n');

  const { text, model } = await generateWithUserKey(
    apiKey,
    () => ({
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: mime,
                data: params.audioBase64,
              },
            },
            { text: instruction },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            transcript: { type: 'STRING' },
            sentences: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  english: { type: 'STRING' },
                  arabic: { type: 'STRING' },
                },
                required: ['english', 'arabic'],
              },
            },
          },
          required: ['sentences'],
        },
      },
    }),
    { onRetryStatus }
  );

  const parsed = JSON.parse(stripJsonCodeFences(text)) as {
    transcript?: string;
    sentences?: Array<{ english?: string; arabic?: string }>;
  };

  const sentences = (parsed?.sentences ?? [])
    .map((s) => ({
      english: typeof s?.english === 'string' ? s.english.trim() : '',
      arabic: typeof s?.arabic === 'string' ? s.arabic.trim() : '',
    }))
    .filter((s) => s.english.length > 0);

  return {
    sentences,
    transcript: parsed?.transcript?.trim() || sentences.map((s) => s.english).join(' '),
    model,
  };
}

// ==================== 3. SENTENCE TRANSLATION ====================

export async function callUserGeminiTranslateSentences(
  apiKey: string,
  sentences: string[],
  onRetryStatus?: (messageAr: string) => void
): Promise<{ translations: string[]; model: string }> {
  if (sentences.length === 0) {
    return { translations: [], model: verifiedClientModel ?? CLIENT_MODEL_FALLBACK_CHAIN[0] };
  }

  const { text, model } = await generateWithUserKey(
    apiKey,
    () => ({
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Translate each of the following English sentences into clear, natural Modern Standard Arabic suitable for an A2 English learner. Return a JSON array of strings with the exact same length and order (${sentences.length} items).\n\nSentences:\n${JSON.stringify(sentences)}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'ARRAY',
          items: { type: 'STRING' },
        },
      },
    }),
    { onRetryStatus }
  );

  const parsed = JSON.parse(stripJsonCodeFences(text));
  if (!Array.isArray(parsed)) {
    throw new Error('تعذّر قراءة الترجمة من Google Gemini.');
  }

  return {
    translations: sentences.map((_, i) => (typeof parsed[i] === 'string' ? parsed[i].trim() : '')),
    model,
  };
}

// ==================== 4. YOUTUBE CHUNK PROCESSING ====================

export async function callUserGeminiYoutubeChunk(
  apiKey: string,
  body: Record<string, unknown>,
  onRetryStatus?: (messageAr: string) => void
): Promise<{
  sentences: Array<{ english: string; arabic: string }>;
  model: string;
  reachedVideoEnd: boolean;
}> {
  const mode = body.mode;

  if (mode === 'captions') {
    const rawText = typeof body.text === 'string' ? body.text.trim() : '';
    if (!rawText) {
      return {
        sentences: [],
        model: verifiedClientModel ?? CLIENT_MODEL_FALLBACK_CHAIN[0],
        reachedVideoEnd: false,
      };
    }

    const prompt = [
      'Clean and punctuate this part of an English YouTube caption transcript into natural, complete, readable English sentences.',
      'Do NOT summarize, skip, or omit any spoken content from this excerpt.',
      'For each English sentence, provide a clear, natural Modern Standard Arabic translation suitable for an A2 English learner.',
      'Return valid JSON matching the schema.',
      '',
      'Caption excerpt:',
      rawText,
    ].join('\n');

    const { text, model } = await generateWithUserKey(
      apiKey,
      () => ({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              sentences: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    english: { type: 'STRING' },
                    arabic: { type: 'STRING' },
                  },
                  required: ['english', 'arabic'],
                },
              },
            },
            required: ['sentences'],
          },
        },
      }),
      { onRetryStatus }
    );

    const parsed = JSON.parse(stripJsonCodeFences(text)) as {
      sentences?: Array<{ english?: string; arabic?: string }>;
    };
    const sentences = (parsed?.sentences ?? [])
      .map((s) => ({
        english: typeof s?.english === 'string' ? s.english.trim() : '',
        arabic: typeof s?.arabic === 'string' ? s.arabic.trim() : '',
      }))
      .filter((s) => s.english.length > 0);

    return { sentences, model, reachedVideoEnd: false };
  }

  // mode === 'video-chunk'
  const videoId = typeof body.videoId === 'string' ? body.videoId.trim() : '';
  const startSec = typeof body.startSec === 'number' ? Math.max(0, Math.floor(body.startSec)) : 0;
  const endSec =
    typeof body.endSec === 'number' ? Math.max(startSec + 10, Math.floor(body.endSec)) : startSec + 180;

  const videoUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const instruction = [
    `Transcribe ALL spoken English in this YouTube video segment from ${startSec}s to ${endSec}s verbatim, with accurate punctuation and capitalization.`,
    'Do NOT summarize or skip sentences.',
    'Split the transcript into clean, readable individual English sentences.',
    'For each sentence, provide a clear, natural Modern Standard Arabic translation suitable for an A2 English learner.',
    'If the video ended before this segment (no speech remaining), return an empty sentences array and set reachedVideoEnd to true.',
    'Return ONLY valid JSON matching the schema.',
  ].join('\n');

  const { text, model } = await generateWithUserKey(
    apiKey,
    () => ({
      contents: [
        {
          role: 'user',
          parts: [
            {
              fileData: {
                fileUri: videoUrl,
                mimeType: 'video/mp4',
              },
              videoMetadata: {
                startOffset: `${startSec}s`,
                endOffset: `${endSec}s`,
              },
            },
            { text: instruction },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            reachedVideoEnd: { type: 'BOOLEAN' },
            sentences: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  english: { type: 'STRING' },
                  arabic: { type: 'STRING' },
                },
                required: ['english', 'arabic'],
              },
            },
          },
          required: ['sentences'],
        },
      },
    }),
    { onRetryStatus }
  );

  const parsed = JSON.parse(stripJsonCodeFences(text)) as {
    reachedVideoEnd?: boolean;
    sentences?: Array<{ english?: string; arabic?: string }>;
  };

  const sentences = (parsed?.sentences ?? [])
    .map((s) => ({
      english: typeof s?.english === 'string' ? s.english.trim() : '',
      arabic: typeof s?.arabic === 'string' ? s.arabic.trim() : '',
    }))
    .filter((s) => s.english.length > 0);

  return {
    sentences,
    model,
    reachedVideoEnd: Boolean(parsed?.reachedVideoEnd) || sentences.length === 0,
  };
}

// ==================== 5. CUSTOM WORD / SENTENCE AUTO-FILL ====================

export async function callUserGeminiAutoFillItem(
  apiKey: string,
  params: { english: string; kind: 'word' | 'sentence'; level?: CEFRLevel },
  onRetryStatus?: (messageAr: string) => void
): Promise<{
  arabic: string;
  exampleEn: string;
  noteAr: string;
  model: string;
}> {
  const english = params.english.trim();
  const kind = params.kind;
  const learnerLevel = normalizeCefrLevel(params.level);
  const cefrProfile = getClientCefrProfile(learnerLevel);

  const prompt =
    kind === 'word'
      ? [
          `You are helping ${cefrProfile.learnerDesc} add an English word or short expression to their personal vocabulary notebook.`,
          `English word/phrase: "${english}"`,
          `Target CEFR Level: ${learnerLevel}`,
          'Return valid JSON matching the schema with:',
          '- "arabic": Clear, concise, natural Modern Standard Arabic translation of the word or phrase.',
          `- "exampleEn": ${cefrProfile.autofillExampleStyle}`,
          '- "noteAr": A brief, helpful Arabic note (1 short line) giving the part of speech in Arabic, approximate Arabic pronunciation in parentheses, and a short usage hint (e.g. "اسم (أبوينتمنت) — يُستخدم لحجز موعد عمل أو طبيب").',
        ].join('\n')
      : [
          `You are helping ${cefrProfile.learnerDesc} add a full English sentence to their personal study notebook.`,
          `English sentence: "${english}"`,
          `Target CEFR Level: ${learnerLevel}`,
          'Return valid JSON matching the schema with:',
          '- "arabic": Clear, natural Modern Standard Arabic translation of the full sentence.',
          '- "exampleEn": "" (leave empty string for sentences).',
          '- "noteAr": 1 to 2 key English vocabulary words/phrases from this sentence with their Arabic meanings in one short line (e.g. "appointment = موعد · at three = في الساعة الثالثة").',
        ].join('\n');

  const { text, model } = await generateWithUserKey(
    apiKey,
    () => ({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            arabic: { type: 'STRING' },
            exampleEn: { type: 'STRING' },
            noteAr: { type: 'STRING' },
          },
          required: ['arabic', 'exampleEn', 'noteAr'],
        },
      },
    }),
    { onRetryStatus }
  );

  const parsed = JSON.parse(stripJsonCodeFences(text)) as {
    arabic?: unknown;
    exampleEn?: unknown;
    noteAr?: unknown;
  };

  const arabic = typeof parsed?.arabic === 'string' ? parsed.arabic.trim() : '';
  const exampleEn =
    kind === 'word' && typeof parsed?.exampleEn === 'string' ? parsed.exampleEn.trim() : '';
  const noteAr = typeof parsed?.noteAr === 'string' ? parsed.noteAr.trim() : '';

  if (!arabic) {
    throw new Error('تعذّر توليد الترجمة تلقائياً. يمكنك ملء الحقول يدوياً.');
  }

  return { arabic, exampleEn, noteAr, model };
}

// ==================== 6. DAILY STORY («قصة اليوم») ====================

export async function callUserGeminiDailyStory(
  apiKey: string,
  params: {
    dateKey: string;
    level: CEFRLevel;
    topicEn: string;
    topicHint: string;
    dueWords: string[];
  },
  onRetryStatus?: (messageAr: string) => void
): Promise<{
  titleEn: string;
  titleAr: string;
  sentences: Array<{ english: string; arabic: string }>;
  keyWords: Array<{ english: string; arabic: string; exampleEn: string; noteAr: string }>;
  wovenWords: string[];
  wordCount: number;
  level: CEFRLevel;
  model: string;
}> {
  const learnerLevel = normalizeCefrLevel(params.level);
  const dueWords = params.dueWords
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, 5);

  const levelStorySpec: Record<CEFRLevel, string> = {
    A1: 'CEFR A1 (Beginner): Write very short, clear sentences (6–11 words each), basic everyday vocabulary, present simple and simple past only, warm and super easy to follow.',
    A2: 'CEFR A2 (Elementary): Write clear, natural short-to-medium sentences using common everyday vocabulary, simple past/present/future tenses, and relatable practical situations.',
    B1: 'CEFR B1 (Intermediate): Write engaging, connected sentences with natural transitions, opinions or feelings, present perfect/conditionals where natural, and useful workplace or everyday vocabulary.',
    B2: 'CEFR B2 (Upper-Intermediate): Write vivid, fluent, polished prose with rich vocabulary, natural collocations, nuanced thoughts, and varied sentence structures.',
  };

  const dueWordsLine =
    dueWords.length > 0
      ? `The learner has these saved review words due today: ${dueWords.map((w) => `"${w}"`).join(', ')}. Naturally weave at least 2–3 of them (or more if they fit smoothly) into the story without forcing awkward phrasing, and list the ones you actually used in "wovenWords".`
      : 'No saved review words were supplied today, so return an empty array [] for "wovenWords".';

  const prompt = [
    `Write an original, engaging English short story for an Arabic-speaking learner on date ${params.dateKey}.`,
    `Target CEFR Level: ${levelStorySpec[learnerLevel]}`,
    `Topic: ${params.topicEn} (${params.topicHint}).`,
    'Length: STRICTLY between 120 and 180 English words in total across all sentences (about 8 to 13 sentences).',
    dueWordsLine,
    '',
    'Return valid JSON matching the schema with:',
    '- "titleEn": Short, inviting English story title.',
    '- "titleAr": Natural Modern Standard Arabic translation of the title.',
    '- "sentences": Array of sequential story sentences. Each item has ONE complete English sentence in "english" and its natural, fluent Arabic translation in "arabic".',
    '- "keyWords": 6 to 10 important English words or short expressions that actually appear in the story (appropriate for the chosen CEFR level). Each item has "english", "arabic" (clear Arabic meaning), "exampleEn" (short sentence or context from the story), and "noteAr" (brief Arabic pronunciation or usage tip).',
    '- "wovenWords": Array of strings listing only the due saved words from the prompt that actually appear in the story.',
  ].join('\n');

  const { text, model } = await generateWithUserKey(
    apiKey,
    () => ({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            titleEn: { type: 'STRING' },
            titleAr: { type: 'STRING' },
            sentences: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  english: { type: 'STRING' },
                  arabic: { type: 'STRING' },
                },
                required: ['english', 'arabic'],
              },
            },
            keyWords: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  english: { type: 'STRING' },
                  arabic: { type: 'STRING' },
                  exampleEn: { type: 'STRING' },
                  noteAr: { type: 'STRING' },
                },
                required: ['english', 'arabic'],
              },
            },
            wovenWords: {
              type: 'ARRAY',
              items: { type: 'STRING' },
            },
          },
          required: ['titleEn', 'titleAr', 'sentences', 'keyWords', 'wovenWords'],
        },
      },
    }),
    { onRetryStatus }
  );

  const parsed = JSON.parse(stripJsonCodeFences(text)) as {
    titleEn?: unknown;
    titleAr?: unknown;
    sentences?: Array<{ english?: unknown; arabic?: unknown }>;
    keyWords?: Array<{
      english?: unknown;
      arabic?: unknown;
      exampleEn?: unknown;
      noteAr?: unknown;
    }>;
    wovenWords?: unknown;
  };

  const titleEn = typeof parsed?.titleEn === 'string' ? parsed.titleEn.trim() : '';
  const titleAr = typeof parsed?.titleAr === 'string' ? parsed.titleAr.trim() : '';

  const sentences = Array.isArray(parsed?.sentences)
    ? parsed.sentences
        .map((s) => ({
          english: typeof s?.english === 'string' ? s.english.trim() : '',
          arabic: typeof s?.arabic === 'string' ? s.arabic.trim() : '',
        }))
        .filter((s) => s.english.length > 0)
    : [];

  const seenKw = new Set<string>();
  const keyWords = Array.isArray(parsed?.keyWords)
    ? parsed.keyWords
        .map((k) => ({
          english: typeof k?.english === 'string' ? k.english.trim() : '',
          arabic: typeof k?.arabic === 'string' ? k.arabic.trim() : '',
          exampleEn: typeof k?.exampleEn === 'string' ? k.exampleEn.trim() : '',
          noteAr: typeof k?.noteAr === 'string' ? k.noteAr.trim() : '',
        }))
        .filter((k) => {
          if (!k.english || !k.arabic) return false;
          const norm = k.english.toLowerCase();
          if (seenKw.has(norm)) return false;
          seenKw.add(norm);
          return true;
        })
        .slice(0, 10)
    : [];

  const fullStoryLower = sentences.map((s) => s.english).join(' ').toLowerCase();
  const wovenWords = Array.isArray(parsed?.wovenWords)
    ? parsed.wovenWords
        .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
        .map((w) => w.trim())
        .filter((w) => fullStoryLower.includes(w.toLowerCase()))
        .slice(0, 5)
    : [];

  if (!titleEn || sentences.length === 0) {
    throw new Error('تعذّر توليد قصة اليوم بشكل كامل. جرّب إعادة المحاولة.');
  }

  const wordCount = sentences
    .map((s) => s.english)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;

  return {
    titleEn,
    titleAr: titleAr || titleEn,
    sentences,
    keyWords,
    wovenWords,
    wordCount,
    level: learnerLevel,
    model,
  };
}

// ==================== 5. GEMINI TEXT-TO-SPEECH (BYOK) ====================

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i += 1) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function ensurePlayableClientAudioBlob(
  base64Audio: string,
  rawMimeType?: string
): { blob: Blob; mimeType: string } {
  const rawBytes = decodeBase64ToBytes(base64Audio);
  const mime = (rawMimeType || '').toLowerCase();

  // Already a complete WAV file (RIFF....WAVE)
  if (
    rawBytes.length >= 12 &&
    rawBytes[0] === 0x52 &&
    rawBytes[1] === 0x49 &&
    rawBytes[2] === 0x46 &&
    rawBytes[3] === 0x46 &&
    rawBytes[8] === 0x57 &&
    rawBytes[9] === 0x41 &&
    rawBytes[10] === 0x56 &&
    rawBytes[11] === 0x45
  ) {
    return {
      blob: new Blob([rawBytes.buffer as ArrayBuffer], { type: 'audio/wav' }),
      mimeType: 'audio/wav',
    };
  }

  // Already another browser-playable format
  if (
    mime.startsWith('audio/mpeg') ||
    mime.startsWith('audio/mp3') ||
    mime.startsWith('audio/ogg') ||
    mime.startsWith('audio/webm') ||
    mime.startsWith('audio/mp4')
  ) {
    const cleanMime = mime.split(';')[0].trim();
    return {
      blob: new Blob([rawBytes.buffer as ArrayBuffer], { type: cleanMime }),
      mimeType: cleanMime,
    };
  }

  // Wrap raw 16-bit mono PCM (e.g. audio/L16;rate=24000) in a standard 44-byte RIFF/WAVE header
  const rateMatch = mime.match(/rate=(\d+)/i);
  const sampleRate = rateMatch?.[1] ? Number(rateMatch[1]) || 24000 : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = rawBytes.length;

  const wavBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(wavBuffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  new Uint8Array(wavBuffer, 44).set(rawBytes);

  return {
    blob: new Blob([wavBuffer], { type: 'audio/wav' }),
    mimeType: 'audio/wav',
  };
}

async function getVerifiedClientTtsModels(apiKey: string, signal?: AbortSignal): Promise<string[]> {
  const keyFingerprint = `${apiKey.slice(0, 6)}:${apiKey.slice(-4)}:${apiKey.length}`;
  const now = Date.now();
  if (
    cachedClientTtsModels &&
    cachedClientTtsModels.keyFingerprint === keyFingerprint &&
    now - cachedClientTtsModels.fetchedAt < 15 * 60 * 1000
  ) {
    const valid = cachedClientTtsModels.models.filter((m) => !excludedClientTtsModels.has(m));
    if (valid.length > 0) return valid;
  }

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
      {
        headers: { 'x-goog-api-key': apiKey },
        signal,
      }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const available = new Set<string>();
      for (const entry of data.models ?? []) {
        if (!entry?.name) continue;
        const methods = Array.isArray(entry.supportedGenerationMethods)
          ? entry.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) continue;
        const id = entry.name.trim().replace(/^models\//i, '');
        if (!/^gemini-.*-tts/i.test(id)) continue;
        if (excludedClientTtsModels.has(id)) continue;
        available.add(id);
      }

      const ordered: string[] = [];
      for (const preferred of CLIENT_PREFERRED_TTS_MODELS) {
        if (available.has(preferred)) ordered.push(preferred);
      }
      const extras = Array.from(available)
        .filter((id) => !ordered.includes(id))
        .sort((a, b) => {
          const aFlash = /flash/i.test(a) ? 0 : 1;
          const bFlash = /flash/i.test(b) ? 0 : 1;
          if (aFlash !== bFlash) return aFlash - bFlash;
          return b.localeCompare(a);
        });
      ordered.push(...extras);

      if (ordered.length > 0) {
        cachedClientTtsModels = { keyFingerprint, models: ordered, fetchedAt: now };
        return ordered;
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  return CLIENT_PREFERRED_TTS_MODELS.filter((m) => !excludedClientTtsModels.has(m));
}

export async function callUserGeminiTts(params: {
  apiKey: string;
  text: string;
  voice: GeminiTtsVoice;
  signal?: AbortSignal;
}): Promise<{ blob: Blob; mimeType: string; model: string }> {
  const { apiKey, text, voice, signal } = params;
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    throw new Error('النص فارغ.');
  }

  const queue = [...(await getVerifiedClientTtsModels(apiKey, signal))];
  const tried = new Set<string>();
  let lastError: Error | null = null;

  while (queue.length > 0) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const model = queue.shift()!;
    if (tried.has(model) || excludedClientTtsModels.has(model)) continue;
    tried.add(model);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const payload = {
      contents: [
        {
          role: 'user',
          parts: [{ text: cleaned }],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voice },
          },
        },
      },
    };

    for (let attempt = 1; attempt <= CLIENT_MAX_ATTEMPTS_PER_MODEL; attempt += 1) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(payload),
          signal,
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new Error('تعذّر الاتصال بخادم Google Gemini لتوليد الصوت.');
      }

      const data = (await res.json().catch(() => null)) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              inlineData?: { data?: string; mimeType?: string };
            }>;
          };
        }>;
        error?: { message?: string; status?: string; code?: number };
      } | null;

      if (!res.ok) {
        const msg = data?.error?.message || `HTTP ${res.status}`;
        const grpcStatus = data?.error?.status;

        if (res.status === 401 || res.status === 403 || res.status === 400) {
          throw new Error(formatClientGeminiError(msg, res.status));
        }

        if (isModelUnavailableError(msg)) {
          excludedClientTtsModels.add(model);
          lastError = new Error(formatClientGeminiError(msg, res.status));
          break;
        }

        if (isRetryableOverloadError(res.status, msg, grpcStatus)) {
          lastError = new Error(formatClientGeminiError(msg, res.status));
          if (attempt < CLIENT_MAX_ATTEMPTS_PER_MODEL) {
            await sleepMs(CLIENT_RETRY_BACKOFF_MS[attempt - 1]);
            continue;
          }
          break;
        }

        throw new Error(formatClientGeminiError(msg, res.status));
      }

      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const audioPart = parts.find(
        (p) => Boolean(p?.inlineData?.data) && typeof p.inlineData?.data === 'string'
      );
      const base64Audio = audioPart?.inlineData?.data;
      if (!base64Audio) {
        lastError = new Error('لم يُرجع نموذج Gemini بيانات صوتية.');
        break;
      }

      const playable = ensurePlayableClientAudioBlob(base64Audio, audioPart?.inlineData?.mimeType);
      return {
        blob: playable.blob,
        mimeType: playable.mimeType,
        model,
      };
    }
  }

  throw lastError ?? new Error('تعذّر توليد صوت Gemini بمفتاحك الخاص حالياً.');
}



