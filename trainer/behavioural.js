/* ---------------------------------------------------------------------------
 * Behavioural interview questions, with the STAR frame used to answer them.
 *
 *   BEHAVIOURAL_INTRO   short lead-in for the page; trusted HTML
 *   STAR                the four parts of a story, in order, with a prompt
 *                       for what to write in each
 *   BEHAVIOURAL         one entry per question:
 *     id        stable snake_case key; saved answers are stored under it,
 *               so do not rename an id once it has shipped
 *     group     'Technical depth' | 'Teamwork' | 'Ownership and growth' |
 *               'Motivation'
 *     question  as an interviewer would ask it
 *     why       what the interviewer is really checking
 *     tips      short, concrete advice; trusted HTML
 *     pitfalls  common mistakes; trusted HTML
 *
 * The content is static and written by us, so the HTML is trusted. Anything
 * the user types into a STAR box must still be escaped before display.
 * ------------------------------------------------------------------------- */

export const BEHAVIOURAL_INTRO =
  'Technical rounds show whether you can write the code; behavioural rounds decide whether the team wants ' +
  'to work with you, and a weak answer here can sink an otherwise strong interview. Prepare <b>5–6 real ' +
  'stories</b> from your own projects, each written in the STAR shape, and you will find that every story ' +
  'covers several of the questions below. Keep each answer to about <b>2 minutes</b> spoken, and let the ' +
  'interviewer ask for more detail.';

export const STAR = [
  {
    key: 'situation',
    label: 'Situation',
    prompt: 'The context in two or three sentences: product, team, constraints and what was at stake.',
  },
  {
    key: 'task',
    label: 'Task',
    prompt: 'What you personally were responsible for, and what a good outcome looked like.',
  },
  {
    key: 'action',
    label: 'Action',
    prompt: 'The steps you took and why, in order. Say "I", name the tools, and explain the decisions.',
  },
  {
    key: 'result',
    label: 'Result',
    prompt: 'What changed, with a number if you have one, and what you would do differently next time.',
  },
];

export const BEHAVIOURAL = [
  /* ---------------------------------------------------------------- Technical depth */
  {
    id: 'hard_bug',
    group: 'Technical depth',
    question: 'Tell me about the hardest bug you have tracked down.',
    why: 'Whether you debug methodically, forming and testing hypotheses, rather than changing code until the symptom goes away. It also shows how deep into the stack you can go.',
    tips: [
      'Pick a bug with a real mechanism: a race between an ISR and the main loop, stack overflow, a missing <code>volatile</code>, DMA and cache coherency, or a modem AT-command timing issue.',
      'Name the tools: logic analyser, oscilloscope, JTAG/SWD debugger, core dump, fault registers, UART trace, Wireshark on the network side.',
      'Show how you narrowed it down: made it reproducible, ruled out causes one by one, then confirmed the root cause before fixing.',
      'Finish with the result and the prevention: the fix, a regression test, a new assert or a watchdog log that would catch it next time.',
    ],
    pitfalls: [
      'Telling a story where the fix was found by luck, or where you cannot explain why it worked.',
      'Getting lost in register-level detail for five minutes; give the shape first and let them dig.',
    ],
  },
  {
    id: 'field_failure',
    group: 'Technical depth',
    question: 'Describe a failure in the field or in production. How did you handle it?',
    why: 'How you behave under pressure when customers are affected: triage, communication and whether you fix the root cause as well as the symptom.',
    tips: [
      'Separate the immediate containment (rollback, config change, field workaround) from the permanent fix.',
      'Explain how you got data from devices you could not touch: remote logs, crash reports, reset-reason counters, modem diagnostics, returned units.',
      'Mention the process side: who you kept informed, and how the fix was validated before an OTA update or a new release.',
      'Close with what changed afterwards, such as better telemetry, a soak test or a stricter release checklist.',
    ],
    pitfalls: [
      'Blaming another team, the hardware or the customer without owning your part.',
      'Choosing an incident so small that it does not show any pressure or judgement.',
    ],
  },
  {
    id: 'design_tradeoff',
    group: 'Technical depth',
    question: 'Tell me about a design trade-off you made under tight constraints, such as memory, power or cost.',
    why: 'Whether you understand that embedded design is about trade-offs, and can weigh options with evidence instead of preference.',
    tips: [
      'State the hard limit clearly: RAM or flash budget, battery life target, BOM cost, real-time deadline, or certification constraint.',
      'Describe at least two options you considered, for example static versus dynamic allocation, polling versus interrupts, PSM/eDRX versus staying connected.',
      'Show how you measured: map file sizes, stack high-water marks, current profiling with a power analyser, timing with a scope.',
      'Quantify the outcome from your own measurements and say what you gave up to get it.',
    ],
    pitfalls: [
      'Presenting the choice as obvious, with no alternative considered.',
      'Quoting numbers you cannot back up when the interviewer asks how you measured them.',
    ],
  },
  {
    id: 'hardware_bringup',
    group: 'Technical depth',
    question: 'Tell me about working with hardware engineers, for example during board bring-up.',
    why: 'Embedded roles sit between hardware and software. They want to know you can debug across that boundary and work with hardware colleagues without finger-pointing.',
    tips: [
      'Pick a moment where it was unclear whether the fault was hardware or firmware, and show how you found out together.',
      'Mention reading schematics and datasheets, checking signals with a scope or logic analyser, and writing small test firmware to isolate one peripheral.',
      'Show how you shared evidence: captures, register dumps, a minimal reproduction, rather than opinions.',
      'If relevant, mention errata, pin-muxing, clock configuration or power sequencing issues you uncovered.',
    ],
    pitfalls: [
      'Saying "it turned out to be a hardware problem" as if that ended your involvement.',
      'Claiming hardware knowledge you cannot defend under follow-up questions.',
    ],
  },

  /* ---------------------------------------------------------------- Teamwork */
  {
    id: 'disagreement',
    group: 'Teamwork',
    question: 'Tell me about a time you disagreed with a colleague or your lead.',
    why: 'Whether you can disagree respectfully, argue with data, and commit to a decision once it is made, even if it went against you.',
    tips: [
      'Choose a technical disagreement, such as an architecture, an RTOS choice or a test strategy, not a personality clash.',
      'Show that you understood their reasons before pushing your own view.',
      'Explain how it was resolved: a prototype, a measurement, a review with a third person, or a time-boxed trial.',
      'It is fine if you lost the argument; say what you learnt and how you supported the decision.',
    ],
    pitfalls: [
      'Telling a story in which you were completely right and the other person looks foolish.',
      'Going around your lead or escalating without first trying to resolve it directly.',
    ],
  },
  {
    id: 'helping_teammate',
    group: 'Teamwork',
    question: 'Tell me about a time you mentored or helped a teammate.',
    why: 'Whether you make the people around you better. For mid-level roles they are checking that you can grow into a senior position.',
    tips: [
      'Be specific about what you did: pair debugging, walking through a driver, writing an onboarding note, reviewing their first pull requests.',
      'Show that you helped them learn rather than doing the work for them.',
      'Give a result that belongs to them: they shipped a feature, took over a module, or now help others.',
    ],
    pitfalls: [
      'Sounding condescending about the person you helped.',
      'Describing only a single quick answer to a question rather than real support over time.',
    ],
  },
  {
    id: 'code_review_feedback',
    group: 'Teamwork',
    question: 'Tell me about a code review where you gave or received hard feedback.',
    why: 'Whether you can take criticism without getting defensive, and give it in a way that improves the code without damaging the relationship.',
    tips: [
      'A received-feedback story is often stronger: show that you listened, checked, and changed your approach.',
      'Use a concrete embedded issue, such as unsafe shared state with an ISR, unchecked return codes, blocking calls in a callback, or a magic delay instead of a proper wait.',
      'If you gave the feedback, explain how you kept it about the code and suggested a better option.',
      'Mention any lasting change: a coding guideline, a static analysis rule (for example MISRA C checks), or a review checklist item.',
    ],
    pitfalls: [
      'Picking a trivial style comment that does not count as hard feedback.',
      'Sounding as if you accept every comment without thinking; good engineers discuss and sometimes push back.',
    ],
  },
  {
    id: 'unclear_requirements',
    group: 'Teamwork',
    question: 'Tell me about a time the requirements were unclear or kept changing.',
    why: 'Whether you clarify early and protect the project, or build the wrong thing quietly. Common in startups and in defence projects with formal specifications.',
    tips: [
      'Show that you asked questions early and wrote down your assumptions so others could confirm them.',
      'Mention concrete clarifying tools: a short interface document, a state diagram, an agreed AT-command or message format, or acceptance criteria.',
      'Explain how you kept the design flexible where the uncertainty was, for example a configurable parameter or a clean hardware abstraction layer.',
      'For regulated or defence work, show you respect the formal change process rather than working around it.',
    ],
    pitfalls: [
      'Complaining about product managers or customers.',
      'Saying you just waited until the requirements were final.',
    ],
  },

  /* ---------------------------------------------------------------- Ownership and growth */
  {
    id: 'missed_deadline',
    group: 'Ownership and growth',
    question: 'Tell me about a time you missed a deadline or a project failed.',
    why: 'Whether you own mistakes, raise risks early, and learn from them. Candidates who claim they have never failed are not believed.',
    tips: [
      'Choose a real miss with real consequences, but not a disaster that was mostly your fault through carelessness.',
      'Explain when you saw the risk and when you told people; early warning is what interviewers want to hear.',
      'Be honest about your own part, then describe what you did to recover: re-scoping, a phased release, extra testing.',
      'Spend a good part of the answer on what you now do differently, such as better estimates for hardware dependencies.',
    ],
    pitfalls: [
      'A disguised strength, such as "I worked too hard", or a story where someone else was entirely to blame.',
      'No clear lesson at the end.',
    ],
  },
  {
    id: 'learn_fast',
    group: 'Ownership and growth',
    question: 'Tell me about a time you had to learn a new technology quickly.',
    why: 'Embedded stacks change from job to job. They want evidence that you can get productive on a new MCU, RTOS, protocol or toolchain without long hand-holding.',
    tips: [
      'Pick something concrete: a new MCU family, Zephyr or FreeRTOS, MQTT or CoAP, LTE-M/NB-IoT modem integration, BLE, or a new build system.',
      'Describe your method: datasheet and reference manual, vendor examples, a small throwaway prototype, then the real code.',
      'Give a time frame and what you delivered at the end of it.',
      'Link it to the role: show the same approach would help you learn their stack.',
    ],
    pitfalls: [
      'Listing what you learnt without saying how you learnt it.',
      'Exaggerating your level; the interviewer may ask detailed questions on that exact technology.',
    ],
  },
  {
    id: 'where_in_five_years',
    group: 'Ownership and growth',
    question: 'Where do you see yourself in a few years?',
    why: 'Whether your goals fit the role and whether you are likely to stay and grow with them.',
    tips: [
      'Give a direction rather than a job title: deeper in a domain such as connectivity or low-power design, or towards technical leadership.',
      'Connect it to what this company offers, for example complex products, a mature engineering process or broad exposure at a startup.',
      'It is fine to say you want to own a subsystem end to end, or to mentor others.',
    ],
    pitfalls: [
      'Saying you want to move out of engineering soon, or into an unrelated field.',
      'Being so vague ("wherever the company needs me") that it sounds rehearsed.',
    ],
  },

  /* ---------------------------------------------------------------- Motivation */
  {
    id: 'why_company',
    group: 'Motivation',
    question: 'Why do you want to work here, and why embedded?',
    why: 'Whether you have researched the company and actually enjoy working close to hardware, rather than applying everywhere.',
    tips: [
      'Mention something specific about their products, customers or technology, for example their chips, their defence and aerospace systems, or their IoT platform.',
      'For embedded, give a personal reason: you like seeing code move real hardware, working under constraints, or debugging with a scope.',
      'Link your past work to their needs, for example cellular modem experience for a connected-device team.',
      'Keep it to about a minute; this is often an opening question.',
    ],
    pitfalls: [
      'Generic answers that would fit any company, or talking mostly about salary and location.',
      'Getting basic facts about the company or its products wrong.',
    ],
  },
  {
    id: 'why_leaving',
    group: 'Motivation',
    question: 'Why are you leaving your current role?',
    why: 'Whether you are moving towards something or just running away, and whether you speak professionally about your current employer.',
    tips: [
      'Frame it as moving towards something this role offers: more ownership, a different domain, larger systems, or more hardware exposure.',
      'Stay positive or neutral about your current employer; Singapore\'s embedded industry is small and people talk.',
      'Be ready for the practical follow-ups that are common in Singapore: your <b>notice period</b> (often one to three months) and your <b>expected salary</b>. Know your number and the reasoning behind it.',
      'If you are on an Employment Pass or S Pass, be ready to say so plainly when asked.',
    ],
    pitfalls: [
      'Criticising your manager, team or company.',
      'Making it sound as if money is the only reason.',
    ],
  },
  {
    id: 'questions_for_us',
    group: 'Motivation',
    question: 'What questions do you have for us?',
    why: 'Whether you are genuinely interested and think like an engineer about the work. Saying "no questions" signals low interest.',
    tips: [
      'Ask about the work: "What MCUs, RTOS and toolchain does the team use, and how is firmware tested before release?"',
      'Ask about the team: "How are hardware and firmware teams organised, and how do they work together during bring-up?"',
      'Ask about delivery: "How are firmware updates delivered to devices in the field, and how are field issues fed back to the team?"',
      'Ask about growth and expectations: "What would a good first six months look like in this role?"',
    ],
    pitfalls: [
      'Asking about leave, bonuses or working hours in the first technical round; save these for HR or the offer stage.',
      'Asking something that is clearly answered on their website.',
    ],
  },
];
