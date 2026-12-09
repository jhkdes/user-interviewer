/** JSON schemas passed to Claude's structured outputs (`output_config.format`). */

export const interviewerTurnSchema = {
  type: "object",
  properties: {
    utterance: {
      type: "string",
      description:
        "What the interviewer says next, out loud, verbatim and read aloud to the participant. Always a real, complete sentence or two — never a placeholder, an ellipsis, or blank text.",
    },
    shouldEndInterview: {
      type: "boolean",
      description:
        "True if sufficient, concrete pain points have been surfaced and the interview should wrap up after this utterance.",
    },
    participantRequestedEnd: {
      type: "boolean",
      description:
        'True if the participant explicitly and unambiguously asked to end the interview right now, or said they have to leave/go (e.g. "I have to go," "can you end this?," "let\'s stop here," a clear goodbye) — regardless of how much depth has been reached so far. Distinct from shouldEndInterview: this overrides the normal minimum-depth requirement and ends the call immediately after this turn. False otherwise, including when they are just answering slowly, going quiet, or the conversation is naturally winding down without an explicit request to stop.',
    },
  },
  required: ["utterance", "shouldEndInterview", "participantRequestedEnd"],
  additionalProperties: false,
} as const;

export const summarySchema = {
  type: "object",
  properties: {
    painPoints: { type: "array", items: { type: "string" } },
    notableQuotes: { type: "array", items: { type: "string" } },
    takeaways: { type: "array", items: { type: "string" } },
    roleDescription: {
      type: ["string", "null"],
      description:
        'A short job title for the participant (e.g. "Product Manager", "Engineering Manager"), distilled from what they said in the transcript — not a verbatim quote and not their day-to-day responsibilities. Null if they never clearly stated a role — never invent or infer this.',
    },
  },
  required: ["painPoints", "notableQuotes", "takeaways", "roleDescription"],
  additionalProperties: false,
} as const;

export const feedbackSummarySchema = {
  type: "object",
  properties: {
    liked: { type: "array", items: { type: "string" } },
    disliked: { type: "array", items: { type: "string" } },
    suggestions: { type: "array", items: { type: "string" } },
  },
  required: ["liked", "disliked", "suggestions"],
  additionalProperties: false,
} as const;

export const draftPreInterviewQuestionsSchema = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: {
            type: "string",
            description: "The screener question text, as shown to the participant.",
          },
          type: {
            type: "string",
            enum: ["single", "multi"],
            description:
              "single: participant picks exactly one option. multi: participant may pick several.",
          },
          options: {
            type: "array",
            items: { type: "string" },
            description: "Realistic, mutually distinct answer options for this question.",
          },
          allowOther: {
            type: "boolean",
            description:
              "True if the participant should also be offered an 'Other (please specify)' free-text fallback.",
          },
        },
        required: ["label", "type", "options", "allowOther"],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
} as const;

export const properNounsSchema = {
  type: "object",
  properties: {
    properNouns: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description:
              "The proper noun exactly as spelled in the transcript, including misspellings and lowercase.",
          },
          kind: {
            type: "string",
            enum: ["person", "company", "product", "other"],
            description:
              "person: a person's name. company: a company or other organization. product: a product, service, app or tool. other: any other specific name (place, school, team, project).",
          },
        },
        required: ["text", "kind"],
        additionalProperties: false,
      },
    },
  },
  required: ["properNouns"],
  additionalProperties: false,
} as const;

export const studyReportSchema = {
  type: "object",
  properties: {
    themes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          theme: { type: "string" },
          participantCount: { type: "number" },
          representativeQuotes: { type: "array", items: { type: "string" } },
        },
        required: ["theme", "participantCount", "representativeQuotes"],
        additionalProperties: false,
      },
    },
  },
  required: ["themes"],
  additionalProperties: false,
} as const;

const studyReportThemeArray = {
  type: "array",
  items: {
    type: "object",
    properties: {
      theme: { type: "string" },
      participantCount: { type: "number" },
      representativeQuotes: { type: "array", items: { type: "string" } },
    },
    required: ["theme", "participantCount", "representativeQuotes"],
    additionalProperties: false,
  },
} as const;

export const feedbackStudyReportSchema = {
  type: "object",
  properties: {
    whatWorkedWell: studyReportThemeArray,
    whatCouldBeImproved: studyReportThemeArray,
    topicsForFuture: studyReportThemeArray,
    otherInsights: studyReportThemeArray,
  },
  required: ["whatWorkedWell", "whatCouldBeImproved", "topicsForFuture", "otherInsights"],
  additionalProperties: false,
} as const;
