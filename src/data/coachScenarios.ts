import { CoachScenario } from '../types/learning';

export const COACH_SCENARIOS: CoachScenario[] = [
  {
    id: 'it-interview',
    number: '01',
    titleAr: 'مقابلة عمل لوظيفة IT',
    titleEn: 'Job interview for an IT position',
    aiRoleAr: 'مسؤول التوظيف (Interviewer)',
    aiRoleEn: 'IT Hiring Manager',
    learnerRoleAr: 'أنت: متقدم لوظيفة تقنية معلومات / دعم فني',
    descriptionAr:
      'تدرّب على الإجابة عن أسئلة مقابلات الـ IT: خبرتك اليومية، حل مشاكل الشبكة والأجهزة، والتعامل مع المستخدمين.',
    levelTag: 'CEFR A2–B1',
    helpfulStartersEn: [
      'I have two years of experience in IT support.',
      'I usually troubleshoot network and printer issues.',
      'My main strength is staying calm and solving problems step by step.',
    ],
  },
  {
    id: 'helpdesk-call',
    number: '02',
    titleAr: 'مكالمة دعم فني مع عميل',
    titleEn: 'Help Desk call with a customer',
    aiRoleAr: 'عميل يواجه مشكلة تقنية (Customer)',
    aiRoleEn: 'Office Customer',
    learnerRoleAr: 'أنت: مهندس / موظف الدعم الفني (Help Desk)',
    descriptionAr:
      'ساعد عميلاً يتصل بك بسبب مشكلة في الإنترنت أو كلمة المرور أو الطابعة، ووجّهه خطوة بخطوة باللغة الإنجليزية.',
    levelTag: 'CEFR A2–B1',
    helpfulStartersEn: [
      'Hello, IT Help Desk. How can I help you today?',
      'Please restart your router and wait one minute.',
      'Let me reset your password right now.',
    ],
  },
  {
    id: 'small-talk',
    number: '03',
    titleAr: 'التعريف بالنفس ومحادثة خفيفة',
    titleEn: 'Introducing yourself & small talk',
    aiRoleAr: 'زميل جديد في العمل (New Colleague)',
    aiRoleEn: 'New Colleague',
    learnerRoleAr: 'أنت: تتعرف على زميل جديد في استراحة القهوة',
    descriptionAr:
      'تدرّب على التعريف بنفسك وبعملك، الحديث عن يومك أو هواياتك، وإدارة محادثة ودودة وخفيفة بثقة.',
    levelTag: 'CEFR A2',
    helpfulStartersEn: [
      'Hi! Nice to meet you. I work in the IT department.',
      'I enjoy reading and walking after work.',
      'How was your weekend?',
    ],
  },
  {
    id: 'restaurant',
    number: '04',
    titleAr: 'في المطعم',
    titleEn: 'At a restaurant',
    aiRoleAr: 'النادل (Waiter)',
    aiRoleEn: 'Waiter',
    learnerRoleAr: 'أنت: ضيف تطلب طعامك ومشروبك في المطعم',
    descriptionAr:
      'تدرّب على طلب طاولة، اختيار الوجبة والمشروب، السؤال عن الأطباق الموصى بها، وطلب الفاتورة بلباقة.',
    levelTag: 'CEFR A2',
    helpfulStartersEn: [
      'A table for one, please.',
      'Could I see the menu, please?',
      'I would like grilled chicken and a bottle of water, please.',
    ],
  },
  {
    id: 'travel-directions',
    number: '05',
    titleAr: 'السفر والسؤال عن الاتجاهات',
    titleEn: 'Travel & asking directions',
    aiRoleAr: 'شخص محلي في الشارع (Passerby)',
    aiRoleEn: 'Local Passerby',
    learnerRoleAr: 'أنت: مسافر تسأل عن الطريق والمواصلات',
    descriptionAr:
      'تدرّب على السؤال عن محطة القطار أو الفندق أو المطار، وفهم الاتجاهات البسيطة مثل يمين ويسار ومدة المشي.',
    levelTag: 'CEFR A2–B1',
    helpfulStartersEn: [
      'Excuse me, how do I get to the train station?',
      'Is it far from here on foot?',
      'Which bus goes to the city center?',
    ],
  },
];
