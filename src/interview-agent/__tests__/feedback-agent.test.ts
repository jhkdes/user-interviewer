import { describe, expect, it } from "vitest";
import { FakeLLMProvider } from "@/llm";
import {
  CHECK_IN_LEAD_MS,
  CHECK_IN_UTTERANCE,
  FeedbackAgent,
  OPEN_FLOOR_UTTERANCE,
  TEXT_TIME_CAP_UTTERANCE,
  VOICE_TIME_CAP_UTTERANCE,
  WRAP_UP_LEAD_MS,
} from "../feedback-agent";
import { FEEDBACK_HARD_CAP_MS, FEEDBACK_TEXT_HARD_CAP_MS } from "../termination";

const context = {
  participantFirstName: "Sam",
  studyTitle: "Post-webinar feedback",
  studyDescription: "quick check-in after today's session",
  feedbackQuestions: ["What did you think of the content?"],
  customPrompt: null,
};

const START = new Date("2026-01-01T00:00:00.000Z");

describe("FeedbackAgent.generateNextTurn", () => {
  it("passes a feedback system prompt built from the context to the LLM adapter", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Hi Sam", shouldEndInterview: false }]);
    const agent = new FeedbackAgent(llm);

    await agent.generateNextTurn({
      context,
      conversationHistory: [],
      interviewStartedAt: START,
      now: START,
    });

    const call = llm.calls.generateInterviewerTurn[0];
    expect(call.systemPrompt).toContain("Sam");
    expect(call.systemPrompt).toContain("What did you think of the content?");
    expect(call.conversationHistory).toEqual([]);
  });

  it("returns the LLM's utterance and keeps the call going when nothing terminates it", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Tell me more", shouldEndInterview: false }]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: [{ speaker: "participant", text: "It was fine." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 60_000),
    });

    expect(result).toEqual({
      utterance: "Tell me more",
      isInterviewOver: false,
      terminationReason: null,
      openFloorJustAsked: false,
    });
  });

  it("ends immediately when the LLM signals an explicit participant request to end, with no minimum-depth gate", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      {
        utterance: "Of course, thanks for the time.",
        shouldEndInterview: false,
        participantRequestedEnd: true,
      },
    ]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: [{ speaker: "participant", text: "I have to go." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 30_000),
    });

    expect(result.isInterviewOver).toBe(true);
    expect(result.terminationReason).toBe("participant-requested");
  });

  it("appends OPEN_FLOOR_UTTERANCE to the model's own utterance, rather than replacing it, the first time shouldEndInterview is true", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      { utterance: "Thanks, that covers everything I wanted to ask.", shouldEndInterview: true },
    ]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: [{ speaker: "participant", text: "It was great." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 60_000),
    });

    expect(result.utterance).toBe(
      `Thanks, that covers everything I wanted to ask. ${OPEN_FLOOR_UTTERANCE}`,
    );
    expect(result.isInterviewOver).toBe(false);
    expect(result.openFloorJustAsked).toBe(true);
  });

  it("does not append the open floor question again, and does not force a close, once it's already been asked and a normal turn followed", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      { utterance: "Got it, thanks for sharing that.", shouldEndInterview: true },
    ]);
    const agent = new FeedbackAgent(llm);

    const history = [
      { speaker: "interviewer" as const, text: OPEN_FLOOR_UTTERANCE },
      { speaker: "participant" as const, text: "Actually, one more thing." },
      { speaker: "interviewer" as const, text: "Sure, go ahead." },
      { speaker: "participant" as const, text: "The onboarding email was confusing." },
    ];

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: history,
      interviewStartedAt: START,
      now: new Date(START.getTime() + 90_000),
    });

    // isClosingTurn is only true when the open floor question was the single
    // most recent interviewer utterance — here it wasn't ("Sure, go ahead."
    // was), so the deterministic forced-close doesn't apply, and the open
    // floor line is never re-appended once it's already been asked once.
    expect(result.utterance).toBe("Got it, thanks for sharing that.");
    expect(result.isInterviewOver).toBe(false);
    expect(result.openFloorJustAsked).toBe(false);
  });

  it("forces a close on the turn immediately following the open-floor question, regardless of the model's own signal", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      { utterance: "Got it, thanks so much for your time today!", shouldEndInterview: false },
    ]);
    const agent = new FeedbackAgent(llm);

    const history = [
      {
        speaker: "interviewer" as const,
        text: "Thanks for that. Before we wrap up, is there anything else on your mind about today's session?",
      },
      { speaker: "participant" as const, text: "Nope, that's everything." },
    ];

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: history,
      interviewStartedAt: START,
      now: new Date(START.getTime() + 90_000),
    });

    expect(result.utterance).toBe("Got it, thanks so much for your time today!");
    expect(result.isInterviewOver).toBe(true);
    expect(result.terminationReason).toBe("llm-self-assessed");
    expect(result.openFloorJustAsked).toBe(false);
  });

  it("still recognizes the open floor question as already asked when the provider replays a slightly reworded version of it", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Wonderful, thanks!", shouldEndInterview: true }]);
    const agent = new FeedbackAgent(llm);

    const history = [
      {
        speaker: "interviewer" as const,
        text: "Great — is there anything else on your mind about today's session before we finish up?",
      },
      { speaker: "participant" as const, text: "No, all good." },
    ];

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: history,
      interviewStartedAt: START,
      now: new Date(START.getTime() + 90_000),
    });

    expect(result.isInterviewOver).toBe(true);
    expect(result.openFloorJustAsked).toBe(false);
  });

  it("ends the call at the hard cap even if the LLM wants to continue", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "One more thing...", shouldEndInterview: false }]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: [{ speaker: "participant", text: "..." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + FEEDBACK_HARD_CAP_MS),
    });

    expect(result.isInterviewOver).toBe(true);
    expect(result.terminationReason).toBe("time-cap");
    // The hard cap wins outright. A spoken call ends on the goodbye alone: the
    // model is not asked, so its unanswered question can never come before it.
    expect(result.utterance).toBe(VOICE_TIME_CAP_UTTERANCE);
    expect(llm.calls.generateInterviewerTurn).toHaveLength(0);
  });

  it("prioritizes the hard cap over the open-floor append when both would apply on the same turn", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      { utterance: "I think we've covered everything.", shouldEndInterview: true },
    ]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: [{ speaker: "participant", text: "..." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + FEEDBACK_HARD_CAP_MS),
    });

    expect(result.isInterviewOver).toBe(true);
    expect(result.terminationReason).toBe("time-cap");
    expect(result.utterance).toBe(VOICE_TIME_CAP_UTTERANCE);
    expect(result.openFloorJustAsked).toBe(false);
  });

  it("honors shouldEndInterview even with a single participant turn — no minimum-depth floor for feedback studies", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Great, thanks!", shouldEndInterview: true }]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      conversationHistory: [{ speaker: "participant", text: "It was good." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 30_000),
    });

    // Not ended outright — the open-floor question gets appended first.
    expect(result.isInterviewOver).toBe(false);
    expect(result.openFloorJustAsked).toBe(true);
  });
});

describe("FeedbackAgent.generateNextTurnStreaming", () => {
  it("yields the model's text-deltas unchanged, live, before the done event resolves", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurnStreams([
      { textChunks: ["Tell ", "me more."], shouldEndInterview: false },
    ]);
    const agent = new FeedbackAgent(llm);

    const events = [];
    for await (const event of agent.generateNextTurnStreaming({
      context,
      conversationHistory: [{ speaker: "participant", text: "It was fine." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 60_000),
    })) {
      events.push(event);
    }

    expect(events[0]).toEqual({ type: "text-delta", text: "Tell " });
    expect(events[1]).toEqual({ type: "text-delta", text: "me more." });
    expect(events[events.length - 1]).toMatchObject({
      type: "done",
      result: { utterance: "Tell me more.", isInterviewOver: false },
    });
  });

  it("appends the open-floor question as one additional text-delta after the model's own text, never retracting what was already streamed", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurnStreams([
      { textChunks: ["That covers ", "everything."], shouldEndInterview: true },
    ]);
    const agent = new FeedbackAgent(llm);

    const events = [];
    for await (const event of agent.generateNextTurnStreaming({
      context,
      conversationHistory: [{ speaker: "participant", text: "It was great." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 60_000),
    })) {
      events.push(event);
    }

    const textDeltas = events.filter((e) => e.type === "text-delta");
    expect(textDeltas.map((e) => e.text)).toEqual([
      "That covers ",
      "everything.",
      ` ${OPEN_FLOOR_UTTERANCE}`,
    ]);
    const done = events[events.length - 1];
    expect(done).toMatchObject({
      type: "done",
      result: {
        utterance: `That covers everything. ${OPEN_FLOOR_UTTERANCE}`,
        isInterviewOver: false,
        openFloorJustAsked: true,
      },
    });
  });

  it("produces the same result as the non-streaming path on the hard cap", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurnStreams([
      { textChunks: ["One more thing..."], shouldEndInterview: false },
    ]);
    const agent = new FeedbackAgent(llm);

    const events = [];
    for await (const event of agent.generateNextTurnStreaming({
      context,
      conversationHistory: [{ speaker: "participant", text: "..." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + FEEDBACK_HARD_CAP_MS),
    })) {
      events.push(event);
    }

    const done = events[events.length - 1];
    expect(done).toMatchObject({
      type: "done",
      result: {
        utterance: VOICE_TIME_CAP_UTTERANCE,
        isInterviewOver: true,
        terminationReason: "time-cap",
      },
    });
    const deltas = events.flatMap((e) => (e.type === "text-delta" ? [e.text] : []));
    expect(deltas).toEqual([VOICE_TIME_CAP_UTTERANCE]);
    expect(llm.calls.generateInterviewerTurnStreaming).toHaveLength(0);
  });
});

describe("FeedbackAgent text channel", () => {
  const textContext = { ...context, channel: "text" as const };
  const afterCap = new Date(START.getTime() + FEEDBACK_TEXT_HARD_CAP_MS);

  it("uses the written-chat prompt", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Hi Sam!", shouldEndInterview: false }]);

    await new FeedbackAgent(llm).generateNextTurn({
      context: textContext,
      conversationHistory: [],
      interviewStartedAt: START,
      now: START,
    });

    expect(llm.calls.generateInterviewerTurn[0].systemPrompt).toContain(
      "## This is a written chat",
    );
  });

  it("appends the fixed closing line when the time cap ends the interview", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Thanks, that helps.", shouldEndInterview: false }]);

    const result = await new FeedbackAgent(llm).generateNextTurn({
      context: textContext,
      conversationHistory: [{ speaker: "participant", text: "It was fine." }],
      interviewStartedAt: START,
      now: afterCap,
    });

    expect(result).toMatchObject({
      utterance: `Thanks, that helps. ${TEXT_TIME_CAP_UTTERANCE}`,
      isInterviewOver: true,
      terminationReason: "time-cap",
      openFloorJustAsked: false,
    });
  });

  it("asks the model for a question-free acknowledgment once the cap has passed", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Thanks.", shouldEndInterview: false }]);

    await new FeedbackAgent(llm).generateNextTurn({
      context: textContext,
      conversationHistory: [{ speaker: "participant", text: "It was fine." }],
      interviewStartedAt: START,
      now: afterCap,
    });

    expect(llm.calls.generateInterviewerTurn[0].systemPrompt).toContain("## Time is up");
  });

  it("does not ask for the time-up acknowledgment before the cap", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Tell me more.", shouldEndInterview: false }]);

    await new FeedbackAgent(llm).generateNextTurn({
      context: textContext,
      conversationHistory: [{ speaker: "participant", text: "It was fine." }],
      interviewStartedAt: START,
      now: new Date(afterCap.getTime() - 1),
    });

    expect(llm.calls.generateInterviewerTurn[0].systemPrompt).not.toContain("## Time is up");
  });

  it("does not add the closing line when the participant asks to leave before the cap", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      { utterance: "Of course, thanks!", shouldEndInterview: false, participantRequestedEnd: true },
    ]);

    const result = await new FeedbackAgent(llm).generateNextTurn({
      context: textContext,
      conversationHistory: [{ speaker: "participant", text: "I need to go." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 60_000),
    });

    expect(result).toMatchObject({
      utterance: "Of course, thanks!",
      isInterviewOver: true,
      terminationReason: "participant-requested",
    });
  });

  it("streams the closing line as a final text delta on the time cap", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurnStreams([
      { textChunks: ["Thanks, ", "that helps."], shouldEndInterview: false },
    ]);

    const events = [];
    for await (const event of new FeedbackAgent(llm).generateNextTurnStreaming({
      context: textContext,
      conversationHistory: [{ speaker: "participant", text: "It was fine." }],
      interviewStartedAt: START,
      now: afterCap,
    })) {
      events.push(event);
    }

    const deltas = events.flatMap((e) => (e.type === "text-delta" ? [e.text] : []));
    expect(deltas.join("")).toBe(`Thanks, that helps. ${TEXT_TIME_CAP_UTTERANCE}`);
    expect(events[events.length - 1]).toMatchObject({
      type: "done",
      result: {
        utterance: `Thanks, that helps. ${TEXT_TIME_CAP_UTTERANCE}`,
        isInterviewOver: true,
        terminationReason: "time-cap",
      },
    });
  });

  it("does not cap a typed interview at the spoken limit", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Tell me more.", shouldEndInterview: false }]);

    const result = await new FeedbackAgent(llm).generateNextTurn({
      context: textContext,
      conversationHistory: [{ speaker: "participant", text: "It was fine." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + FEEDBACK_HARD_CAP_MS + 60_000),
    });

    expect(result).toMatchObject({
      utterance: "Tell me more.",
      isInterviewOver: false,
      terminationReason: null,
    });
    expect(llm.calls.generateInterviewerTurn[0].systemPrompt).not.toContain("## Time is up");
  });

  it("caps a typed interview at 15 minutes, not a moment before", async () => {
    const run = async (offsetMs: number) => {
      const llm = new FakeLLMProvider();
      llm.scriptInterviewerTurns([{ utterance: "Thanks.", shouldEndInterview: false }]);
      return new FeedbackAgent(llm).generateNextTurn({
        context: textContext,
        conversationHistory: [{ speaker: "participant", text: "It was fine." }],
        interviewStartedAt: START,
        now: new Date(START.getTime() + 15 * 60_000 + offsetMs),
      });
    };

    expect((await run(-1)).isInterviewOver).toBe(false);
    expect(await run(0)).toMatchObject({ isInterviewOver: true, terminationReason: "time-cap" });
  });

  it("ends a spoken call with the fixed goodbye at the spoken limit", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "One more thing...", shouldEndInterview: false }]);

    const result = await new FeedbackAgent(llm).generateNextTurn({
      context,
      conversationHistory: [{ speaker: "participant", text: "..." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + FEEDBACK_HARD_CAP_MS),
    });

    expect(result).toMatchObject({
      utterance: VOICE_TIME_CAP_UTTERANCE,
      isInterviewOver: true,
      terminationReason: "time-cap",
    });
    expect(result.utterance).not.toContain("?");
    expect(llm.calls.generateInterviewerTurn).toHaveLength(0);
  });
});

describe("FeedbackAgent heads-up before the hard stop", () => {
  const history = [{ speaker: "participant" as const, text: "It was fine." }];
  const asked = [
    ...history,
    { speaker: "interviewer" as const, text: CHECK_IN_UTTERANCE },
    { speaker: "participant" as const, text: "Mostly the Q and A." },
  ];
  const cap = FEEDBACK_HARD_CAP_MS;
  const run = async (
    elapsedMs: number,
    opts: {
      history?: { speaker: "participant" | "interviewer"; text: string }[];
      channel?: "voice" | "text";
      hardCapMs?: number;
    } = {},
  ) => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Thanks.", shouldEndInterview: false }]);
    const result = await new FeedbackAgent(llm).generateNextTurn({
      context: { ...context, channel: opts.channel ?? "voice" },
      hardCapMs: opts.hardCapMs,
      conversationHistory: opts.history ?? history,
      interviewStartedAt: START,
      now: new Date(START.getTime() + elapsedMs),
    });
    return { result, llm };
  };

  it("asks the scripted heads-up three minutes before the hard stop, without calling the model", async () => {
    const { result, llm } = await run(cap - CHECK_IN_LEAD_MS);

    expect(result).toMatchObject({
      utterance: CHECK_IN_UTTERANCE,
      isInterviewOver: false,
      terminationReason: null,
      timeCheckJustAsked: true,
    });
    expect(llm.calls.generateInterviewerTurn).toHaveLength(0);
  });

  it("streams it as a single piece", async () => {
    const llm = new FakeLLMProvider();
    const events = [];
    for await (const event of new FeedbackAgent(llm).generateNextTurnStreaming({
      context,
      conversationHistory: history,
      interviewStartedAt: START,
      now: new Date(START.getTime() + cap - CHECK_IN_LEAD_MS),
    })) {
      events.push(event);
    }

    expect(events.map((e) => e.type)).toEqual(["text-delta", "done"]);
    expect(events[0]).toEqual({ type: "text-delta", text: CHECK_IN_UTTERANCE });
    expect(events[1]).toMatchObject({ result: { timeCheckJustAsked: true } });
    expect(llm.calls.generateInterviewerTurnStreaming).toHaveLength(0);
  });

  it("is not asked before then, nor twice", async () => {
    expect((await run(cap - CHECK_IN_LEAD_MS - 1)).llm.calls.generateInterviewerTurn).toHaveLength(
      1,
    );
    const again = await run(cap - 90_000, { history: asked });
    expect(again.llm.calls.generateInterviewerTurn).toHaveLength(1);
    expect(again.result.utterance).toBe("Thanks.");
  });

  it("is not asked before the participant has said anything", async () => {
    const { llm } = await run(cap - CHECK_IN_LEAD_MS, { history: [] });
    expect(llm.calls.generateInterviewerTurn).toHaveLength(1);
  });

  it("is skipped when too little time is left to be of use", async () => {
    const { result, llm } = await run(cap - 20_000);
    expect(llm.calls.generateInterviewerTurn).toHaveLength(1);
    expect(result.utterance).toBe("Thanks.");
  });

  it("is not asked once the closing question has been asked", async () => {
    const closing = [
      { speaker: "interviewer" as const, text: OPEN_FLOOR_UTTERANCE },
      { speaker: "participant" as const, text: "Nothing else." },
    ];
    const { llm } = await run(cap - CHECK_IN_LEAD_MS, { history: closing });
    expect(llm.calls.generateInterviewerTurn).toHaveLength(1);
  });

  it("is never part of a typed chat", async () => {
    const { llm } = await run(FEEDBACK_TEXT_HARD_CAP_MS - CHECK_IN_LEAD_MS, { channel: "text" });
    expect(llm.calls.generateInterviewerTurn).toHaveLength(1);
  });

  it("follows the study's own hard stop", async () => {
    const hardCapMs = 10 * 60_000;
    expect(
      (await run(7 * 60_000 - 1, { hardCapMs })).llm.calls.generateInterviewerTurn,
    ).toHaveLength(1);
    expect((await run(7 * 60_000, { hardCapMs })).llm.calls.generateInterviewerTurn).toHaveLength(
      0,
    );
  });

  it("scales down for a short hard stop instead of firing at the start of the call", async () => {
    const hardCapMs = 2 * 60_000;
    expect((await run(59_000, { hardCapMs })).llm.calls.generateInterviewerTurn).toHaveLength(1);
    expect((await run(60_000, { hardCapMs })).result.utterance).toBe(CHECK_IN_UTTERANCE);
  });

  it("tells the model, on the turn after it, to carry on with one question and not to wrap up yet", async () => {
    const { llm } = await run(cap - 150_000, { history: asked });
    expect(
      llm.calls.generateInterviewerTurn[0].systemPrompt.indexOf("## Time is running low"),
    ).toBe(0);
  });

  it("tells the model that a no to the heads-up means a short goodbye, not another question or a recap", async () => {
    const { llm } = await run(cap - 150_000, { history: asked });
    const prompt = llm.calls.generateInterviewerTurn[0].systemPrompt;
    expect(prompt).toContain("if they say no, say they would rather stop");
    expect(prompt).toContain("participantRequestedEnd: true");
    expect(prompt).toContain("no recap");
  });

  it("ends the call when the participant answers the heads-up with a request to stop", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      {
        utterance: "Of course. Thank you so much for your time!",
        shouldEndInterview: false,
        participantRequestedEnd: true,
      },
    ]);

    const result = await new FeedbackAgent(llm).generateNextTurn({
      context: { ...context, channel: "voice" },
      conversationHistory: [
        { speaker: "participant", text: "It was fine." },
        { speaker: "interviewer", text: CHECK_IN_UTTERANCE },
        { speaker: "participant", text: "Uh, no, I think we should wrap up." },
      ],
      interviewStartedAt: START,
      now: new Date(START.getTime() + cap - 150_000),
    });

    expect(result).toMatchObject({
      utterance: "Of course. Thank you so much for your time!",
      isInterviewOver: true,
      terminationReason: "participant-requested",
    });
  });

  it("does not repeat that guidance on later turns", async () => {
    const later = [
      ...asked,
      { speaker: "interviewer" as const, text: "Tell me more about the Q and A." },
      { speaker: "participant" as const, text: "It was useful." },
    ];
    const { llm } = await run(cap - 150_000, { history: later });
    expect(llm.calls.generateInterviewerTurn[0].systemPrompt).not.toContain(
      "## Time is running low",
    );
  });
});

describe("FeedbackAgent wrap-up window", () => {
  // The heads-up has already been given, so the model is being called in the window.
  const history = [
    { speaker: "participant" as const, text: "It was fine." },
    { speaker: "interviewer" as const, text: CHECK_IN_UTTERANCE },
    { speaker: "participant" as const, text: "Mostly the Q and A." },
  ];
  const promptAt = async (
    elapsedMs: number,
    opts: {
      hardCapMs?: number;
      history?: { speaker: "participant" | "interviewer"; text: string }[];
      channel?: "voice" | "text";
    } = {},
  ) => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Thanks.", shouldEndInterview: false }]);
    await new FeedbackAgent(llm).generateNextTurn({
      context: { ...context, channel: opts.channel ?? "voice" },
      hardCapMs: opts.hardCapMs,
      conversationHistory: opts.history ?? history,
      interviewStartedAt: START,
      now: new Date(START.getTime() + elapsedMs),
    });
    return llm.calls.generateInterviewerTurn[0].systemPrompt;
  };

  it("tells the model to go to the closing question in the last two minutes, not before", async () => {
    const start = FEEDBACK_HARD_CAP_MS - WRAP_UP_LEAD_MS;
    expect(await promptAt(start - 1)).not.toContain("## Time is almost up");
    const inWindow = await promptAt(start);
    expect(inWindow.indexOf("## Time is almost up")).toBe(0);
    expect(inWindow).toContain("shouldEndInterview: true");
  });

  it("follows the study's own hard stop", async () => {
    const hardCapMs = 10 * 60_000;
    expect(await promptAt(8 * 60_000 - 1, { hardCapMs })).not.toContain("## Time is almost up");
    expect(await promptAt(8 * 60_000, { hardCapMs })).toContain("## Time is almost up");
  });

  it("gives way to the time-is-up guidance once a typed chat's cap has passed", async () => {
    const prompt = await promptAt(FEEDBACK_TEXT_HARD_CAP_MS, { channel: "text" });
    expect(prompt).toContain("## Time is up");
    expect(prompt).not.toContain("## Time is almost up");
  });

  it("stays quiet once the closing question has been asked", async () => {
    const asked = [
      { speaker: "interviewer" as const, text: OPEN_FLOOR_UTTERANCE },
      { speaker: "participant" as const, text: "Nothing else." },
    ];
    const prompt = await promptAt(FEEDBACK_HARD_CAP_MS - 30_000, { history: asked });
    expect(prompt).not.toContain("## Time is almost up");
  });

  it("does not end the call by itself — only the model's signal brings the closing question", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Thanks, that helps.", shouldEndInterview: true }]);
    const result = await new FeedbackAgent(llm).generateNextTurn({
      context,
      conversationHistory: history,
      interviewStartedAt: START,
      now: new Date(START.getTime() + FEEDBACK_HARD_CAP_MS - 60_000),
    });
    expect(result).toMatchObject({ isInterviewOver: false, openFloorJustAsked: true });
  });

  it("applies to a typed chat too, against its longer cap", async () => {
    expect(
      await promptAt(FEEDBACK_TEXT_HARD_CAP_MS - WRAP_UP_LEAD_MS, { channel: "text" }),
    ).toContain("## Time is almost up");
    expect(await promptAt(FEEDBACK_HARD_CAP_MS - 60_000, { channel: "text" })).not.toContain(
      "## Time is almost up",
    );
  });
});

describe("FeedbackAgent with a study's own closing question", () => {
  const CUSTOM =
    "Is there anything you'd like {{participant_name}} to hear that we haven't covered?";
  const RENDERED = "Is there anything you'd like Sam to hear that we haven't covered?";

  it("appends the study's question (with the participant's name) instead of the standard one", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([
      { utterance: "Thanks, that's everything.", shouldEndInterview: true },
    ]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      closingQuestion: CUSTOM,
      conversationHistory: [{ speaker: "participant", text: "Yes, it was good." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 120_000),
    });

    expect(result.utterance).toBe(`Thanks, that's everything. ${RENDERED}`);
    expect(result.utterance).not.toContain("today's session");
    expect(result.openFloorJustAsked).toBe(true);
    expect(result.isInterviewOver).toBe(false);
  });

  it("recognizes its own question as asked, and closes on the turn after it", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Thank you, take care.", shouldEndInterview: false }]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      closingQuestion: CUSTOM,
      conversationHistory: [
        { speaker: "interviewer", text: `Thanks. ${RENDERED}` },
        { speaker: "participant", text: "No, that's it." },
      ],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 150_000),
    });

    expect(result.isInterviewOver).toBe(true);
    expect(llm.calls.generateInterviewerTurn[0].systemPrompt).toContain("your closing question");
    expect(llm.calls.generateInterviewerTurn[0].systemPrompt).not.toContain(
      "anything else on your mind",
    );
  });

  it("still recognizes it when the provider's transcript changes punctuation and case", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Bye!", shouldEndInterview: false }]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      closingQuestion: CUSTOM,
      conversationHistory: [
        {
          speaker: "interviewer",
          text: "Thanks. IS THERE ANYTHING YOU’D LIKE SAM TO HEAR THAT WE HAVEN’T COVERED",
        },
        { speaker: "participant", text: "Nope." },
      ],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 150_000),
    });

    expect(result.isInterviewOver).toBe(true);
  });

  it("streams the study's own question rather than the standard one", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurnStreams([{ textChunks: ["Thanks."], shouldEndInterview: true }]);
    const agent = new FeedbackAgent(llm);

    const chunks: string[] = [];
    for await (const event of agent.generateNextTurnStreaming({
      context,
      closingQuestion: CUSTOM,
      conversationHistory: [{ speaker: "participant", text: "Done." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 120_000),
    })) {
      if (event.type === "text-delta") chunks.push(event.text);
    }

    expect(chunks.join("")).toContain(RENDERED);
    expect(chunks.join("")).not.toContain("today's session");
  });

  it("keeps the standard behaviour when the study has none", async () => {
    const llm = new FakeLLMProvider();
    llm.scriptInterviewerTurns([{ utterance: "Thanks.", shouldEndInterview: true }]);
    const agent = new FeedbackAgent(llm);

    const result = await agent.generateNextTurn({
      context,
      closingQuestion: null,
      conversationHistory: [{ speaker: "participant", text: "Done." }],
      interviewStartedAt: START,
      now: new Date(START.getTime() + 120_000),
    });

    expect(result.utterance).toBe(`Thanks. ${OPEN_FLOOR_UTTERANCE}`);
  });
});
