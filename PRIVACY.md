# Privacy Policy — سياسة الخصوصية (مسار / Masar)

## English

### 1. What is stored locally on your device
When you use **Masar** without signing in (local mode), all data stays in your browser (`localStorage` and `IndexedDB`):
- Saved words and sentences («محفوظاتي») and their spaced-repetition review schedule.
- Learning progress (XP, streak, completed lessons and exercises).
- Study plan, CEFR level (A1–B2), and voice preferences.
- Cached daily stories, uploaded/recorded audio clips (`IndexedDB`), and cached TTS audio clips (`IndexedDB`).
- Your optional personal **Google Gemini API key** (stored strictly in `localStorage` on your device).

### 2. What is stored in Firebase when you sign in
Signing in (with Google or Email/Password) is completely optional. When you sign in, Masar stores only the following data in Firebase (Authentication + Cloud Firestore under your private document `users/{uid}` with owner-only security rules):
- Account identity: email address, display name, and profile photo URL (from Firebase Authentication).
- Learning sync data in `users/{uid}`: saved items & review schedules, XP/streak/progress history, level/goal/daily-minutes study plan settings, and non-sensitive voice preferences (Gemini TTS toggle & selected voice).

### 3. What is NEVER stored in the cloud
- **Your personal Gemini API key** — it never leaves your browser except when your browser calls Google Gemini directly for AI features you trigger. It is never sent to our server and never written to Firestore.
- **Uploaded or recorded audio files** and local TTS audio caches stay only on your device (`IndexedDB`).

### 4. How to delete your cloud data
- Open **الإعدادات (Settings)** → **الحساب والمزامنة السحابية** → click **«حذف بيانات السحابة» (Delete cloud data)** and confirm. This permanently deletes your `users/{uid}` Firestore document and signs you out while keeping your local copy intact.
- To clear local data on your device, clear site data for this app in your browser settings.

---

## العربية

### ١. ما يُحفظ محلياً على جهازك
يمكنك استخدام تطبيق **مسار** بالكامل بدون تسجيل دخول (الوضع المحلي)، وفي هذه الحالة تبقى جميع بياناتك داخل متصفحك فقط (`localStorage` و `IndexedDB`):
- الكلمات والجمل المحفوظة («محفوظاتي») وجدول المراجعة المتباعدة الخاص بها.
- التقدم الدراسي (نقاط الخبرة XP، السلسلة اليومية، والوحدات والتمارين المكتملة).
- إعدادات المستوى (A1–B2) والهدف والوقت اليومي وتفضيلات الصوت.
- قصص اليوم المحفوظة، والمقاطع الصوتية المرفوعة أو المسجّلة (`IndexedDB`)، وذاكرة الصوت المؤقتة (`IndexedDB`).
- **مفتاح Google Gemini API الخاص بك** (محفوظ محلياً في `localStorage` على جهازك فقط).

### ٢. ما يُحفظ في Firebase عند تسجيل الدخول
تسجيل الدخول (بحساب Google أو البريد الإلكتروني وكلمة المرور) اختياري بالكامل. عند تسجيل الدخول، يُحفظ فقط ما يلي ضمن مستندك الخاص `users/{uid}` المحمي بقواعد وصول للمالك فقط:
- بيانات الحساب: البريد الإلكتروني، الاسم، وصورة الحساب (عبر Firebase Authentication).
- بيانات التعلم للمزامنة داخل `users/{uid}`: قائمة «محفوظاتي» وحالة جدول المراجعة، نقاط الخبرة والسلسلة والتقدم، إعدادات المستوى والخطة اليومية، وتفضيلات الصوت غير الحساسة (تفعيل صوت Gemini ونبرة الصوت).

### ٣. ما لا يُحفظ في السحابة أبداً
- **مفتاح Gemini API الخاص بك** — لا يغادر جهازك أبداً، ولا يُرفع إلى Firebase أو خادم التطبيق، ويُستخدم فقط مباشرة من متصفحك مع Google Gemini عند تشغيل ميزات الذكاء الاصطناعي.
- **الملفات والتسجيلات الصوتية** وذاكرة مقاطع الصوت المؤقتة تبقى محلياً على جهازك فقط.

### ٤. كيفية حذف بياناتك السحابية
- افتح **الإعدادات** ← **الحساب والمزامنة السحابية** ← اضغط **«حذف بيانات السحابة»** وأكّد العملية. سيؤدي ذلك إلى حذف مستندك `users/{uid}` نهائياً من Firestore وتسجيل خروجك مع بقاء نسختك المحلية على جهازك دون مساس.
- لحذف البيانات المحلية على جهازك، يمكنك مسح بيانات الموقع من إعدادات المتصفح.
