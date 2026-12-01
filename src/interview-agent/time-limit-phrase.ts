/**
 * What a spoken feedback interview says when it reaches its hard stop. Said on
 * its own, never after a question: the turn that crosses the cap skips the
 * model altogether (see FeedbackAgent), so the participant hears a goodbye and
 * nothing else.
 */
export const VOICE_TIME_CAP_UTTERANCE =
  "We're out of time, so we'll wrap up here. Thank you so much for your time!";

/**
 * True when the text is that goodbye, as the voice provider transcribed it.
 * Lets the browser tell a call that ended at its hard stop from one that
 * dropped: both end after few turns, but only one deserves a thank-you page.
 */
export function isTimeLimitGoodbye(text: string): boolean {
  const heard = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "");
  return heard.includes("out of time") && heard.includes("wrap up here");
}
