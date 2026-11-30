import { describe, expect, it } from "vitest";
import { buildFeedbackSystemPrompt, TEXT_CHANNEL_GUIDANCE } from "../feedback-system-prompt";
import { RESPONSE_CONTRACT, TEXT_RESPONSE_CONTRACT } from "../shared-prompt-parts";
import { FEEDBACK_TARGET_MINUTES } from "../termination";

const context = {
  participantFirstName: "Sam",
  studyTitle: "Post-webinar feedback",
  studyDescription: "quick check-in after today's session",
  feedbackQuestions: [
    "What did you think of the content and pacing?",
    "Would you recommend this session to a colleague?",
  ],
  customPrompt: null,
  isClosingTurn: false,
};

describe("buildFeedbackSystemPrompt", () => {
  it("includes the participant's name, study title, and description", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toContain("Sam");
    expect(prompt).toContain("Post-webinar feedback");
    expect(prompt).toContain("quick check-in after today's session");
  });

  it("mentions the target duration", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(new RegExp(`${FEEDBACK_TARGET_MINUTES} minutes`));
  });

  it("lists every feedback question as a priority to cover", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toContain("What did you think of the content and pacing?");
    expect(prompt).toContain("Would you recommend this session to a colleague?");
  });

  it("instructs splitting a bundled/double-barreled question into separate ones", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(/split it into two separate questions/i);
  });

  it("instructs concrete-before-abstract phrasing", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(/specific moment or memory/i);
  });

  it("instructs experience-before-judgment ordering", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(/ask what happened before asking for a verdict/i);
  });

  it("instructs neutral, non-leading phrasing", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(/never phrase a question in a way that hints at the answer/i);
  });

  it("instructs balancing what worked and what didn't", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(/both what worked and what didn't/i);
  });

  it("tells the model the system appends its own open-floor question, and not to ask it or say goodbye itself", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(/set shouldEndInterview: true on that turn/i);
    expect(prompt).toMatch(/do not ask the final open-ended catch-all yourself/i);
    expect(prompt).toMatch(/do not say goodbye, wrap up, or give any kind of send-off/i);
    expect(prompt).toMatch(/system automatically appends its own/i);
  });

  it("does not include Discovery-only concepts (Mom Test, pain points)", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).not.toMatch(/mom test/i);
    expect(prompt).not.toMatch(/pain point/i);
  });

  it("appends the shared response contract", () => {
    const prompt = buildFeedbackSystemPrompt(context);
    expect(prompt).toMatch(/## Every response/);
  });

  it("is a pure function of its input", () => {
    expect(buildFeedbackSystemPrompt(context)).toBe(buildFeedbackSystemPrompt(context));
  });

  describe("closing turn", () => {
    it("appends nothing closing-specific when not the closing turn", () => {
      expect(buildFeedbackSystemPrompt(context)).not.toMatch(/## Closing/);
    });

    it("instructs a real, complete goodbye — never another question — on the closing turn", () => {
      const prompt = buildFeedbackSystemPrompt({ ...context, isClosingTurn: true });

      expect(prompt).toMatch(/## Closing/);
      expect(prompt).toMatch(/do not ask another question/i);
      expect(prompt).toMatch(/really is the end of the call/i);
      expect(prompt).toMatch(/warm, complete goodbye/i);
    });

    it("is positioned first in the prompt, not appended at the end", () => {
      const prompt = buildFeedbackSystemPrompt({ ...context, isClosingTurn: true });
      expect(prompt.indexOf("## Closing")).toBe(0);
    });
  });

  describe("with a custom prompt", () => {
    const customPrompt = "You are talking with {{participant_name}} about today's webinar.";

    it("interpolates {{participant_name}}", () => {
      const prompt = buildFeedbackSystemPrompt({ ...context, customPrompt });
      expect(prompt).toContain("You are talking with Sam about today's webinar.");
    });

    it("fully replaces the generated template, including the question-technique guidance", () => {
      const prompt = buildFeedbackSystemPrompt({ ...context, customPrompt });

      expect(prompt).toMatch(/## Every response/);
      expect(prompt).not.toMatch(/## Priorities to cover/);
      expect(prompt).not.toMatch(/split it into two separate questions/i);
      expect(prompt).not.toContain("What did you think of the content and pacing?");
    });

    it("still applies the closing-turn guidance ahead of the custom prompt", () => {
      const prompt = buildFeedbackSystemPrompt({ ...context, customPrompt, isClosingTurn: true });
      expect(prompt.indexOf("## Closing")).toBe(0);
    });

    it("is a pure function of its input", () => {
      const input = { ...context, customPrompt };
      expect(buildFeedbackSystemPrompt(input)).toBe(buildFeedbackSystemPrompt(input));
    });
  });

  describe("channel", () => {
    const customPrompt = "Be {{participant_name}}'s friendly guide.";

    it("produces the spoken prompt when no channel is given or when channel is voice", () => {
      const defaultPrompt = buildFeedbackSystemPrompt(context);
      expect(buildFeedbackSystemPrompt({ ...context, channel: "voice" })).toBe(defaultPrompt);
      expect(defaultPrompt).toContain(RESPONSE_CONTRACT);
      expect(defaultPrompt).not.toContain(TEXT_CHANNEL_GUIDANCE);
      expect(defaultPrompt).not.toContain("written chat");
    });

    it("leaves voice custom prompts and closing guidance untouched too", () => {
      const withVoice = buildFeedbackSystemPrompt({
        ...context,
        customPrompt,
        isClosingTurn: true,
        channel: "voice",
      });
      const withDefault = buildFeedbackSystemPrompt({
        ...context,
        customPrompt,
        isClosingTurn: true,
      });
      expect(withVoice).toBe(withDefault);
      expect(withVoice.endsWith(RESPONSE_CONTRACT)).toBe(true);
    });

    describe("text", () => {
      it("adds the written-chat guidance and ends with the text response contract", () => {
        const prompt = buildFeedbackSystemPrompt({ ...context, channel: "text" });

        expect(prompt).toContain(TEXT_CHANNEL_GUIDANCE);
        expect(prompt.endsWith(TEXT_RESPONSE_CONTRACT)).toBe(true);
        expect(prompt).not.toContain(RESPONSE_CONTRACT);
        // The study content is still there.
        expect(prompt).toContain("What did you think of the content and pacing?");
        expect(prompt).toContain("Sam");
      });

      it("tells the model to keep messages short, skip small talk, and honour a request to leave", () => {
        expect(TEXT_CHANNEL_GUIDANCE).toMatch(/well under about 40 words/);
        expect(TEXT_CHANNEL_GUIDANCE).toContain("How's your week?");
        expect(TEXT_CHANNEL_GUIDANCE).toMatch(/Skip small talk/);
        expect(TEXT_CHANNEL_GUIDANCE).toMatch(/Plain text only/);
        expect(TEXT_CHANNEL_GUIDANCE).toMatch(/need to go/);
      });

      it("appends the guidance after a custom prompt, before the response contract", () => {
        const prompt = buildFeedbackSystemPrompt({ ...context, customPrompt, channel: "text" });

        expect(prompt).toContain("Be Sam's friendly guide.");
        expect(prompt.indexOf("Be Sam's friendly guide.")).toBeLessThan(
          prompt.indexOf(TEXT_CHANNEL_GUIDANCE),
        );
        expect(prompt.indexOf(TEXT_CHANNEL_GUIDANCE)).toBeLessThan(
          prompt.indexOf(TEXT_RESPONSE_CONTRACT),
        );
        expect(prompt).not.toMatch(/## Priorities to cover/);
      });

      it("still prepends the closing guidance", () => {
        const prompt = buildFeedbackSystemPrompt({
          ...context,
          channel: "text",
          isClosingTurn: true,
        });
        expect(prompt.indexOf("## Closing")).toBe(0);
      });

      it("prepends the time-is-up guidance only when timeUp is set", () => {
        const timeUp = buildFeedbackSystemPrompt({ ...context, channel: "text", timeUp: true });
        const notTimeUp = buildFeedbackSystemPrompt({ ...context, channel: "text" });

        expect(timeUp.indexOf("## Time is up")).toBe(0);
        expect(timeUp).toMatch(/Do not ask another question/);
        expect(notTimeUp).not.toContain("## Time is up");
      });

      it("prepends the time-is-up guidance on the voice channel too", () => {
        const voiceTimeUp = buildFeedbackSystemPrompt({
          ...context,
          channel: "voice",
          timeUp: true,
        });
        expect(voiceTimeUp.indexOf("## Time is up")).toBe(0);
      });

      it("prepends the wrap-up guidance only when wrapUp is set, and timeUp wins over it", () => {
        const wrap = buildFeedbackSystemPrompt({ ...context, wrapUp: true });
        expect(wrap.indexOf("## Time is almost up")).toBe(0);
        expect(buildFeedbackSystemPrompt(context)).not.toContain("## Time is almost up");
        const both = buildFeedbackSystemPrompt({ ...context, wrapUp: true, timeUp: true });
        expect(both).toContain("## Time is up");
        expect(both).not.toContain("## Time is almost up");
      });
    });
  });

  describe("TEXT_RESPONSE_CONTRACT", () => {
    it("drops the spoken wording but keeps the decision signals", () => {
      expect(TEXT_RESPONSE_CONTRACT).not.toMatch(/out loud/);
      expect(TEXT_RESPONSE_CONTRACT).not.toMatch(/aloud/);
      expect(TEXT_RESPONSE_CONTRACT).toContain("shouldEndInterview");
      expect(TEXT_RESPONSE_CONTRACT).toContain("participantRequestedEnd");
      expect(TEXT_RESPONSE_CONTRACT).toContain("in the chat");
    });
  });
});
