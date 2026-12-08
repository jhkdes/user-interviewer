// Raw row shapes as they come back from Supabase (snake_case), before mapping to domain types.

export interface StudyRow {
  id: string;
  type: string;
  title: string;
  description: string;
  pre_interview_questions: unknown;
  feedback_questions: unknown;
  research_topic: string | null;
  custom_prompt: string | null;
  report_pipeline: string | null;
  participant_copy: unknown;
  participant_copy_text: unknown;
  subject_name: string | null;
  ended_early_min_turns: number | null;
  target_minutes: number | null;
  hard_stop_minutes: number | null;
  participant_summary_email: boolean | null;
  skip_intake: boolean | null;
  partner_id: string | null;
  owner_ref: string | null;
  first_message: string | null;
  closing_question: string | null;
  link_token: string;
  text_link_token: string | null;
  status: string;
  voice_provider: string;
  created_at: string;
  closed_at: string | null;
  link_extended_at: string | null;
}

export interface InterviewRow {
  id: string;
  study_id: string;
  first_name: string;
  email: string;
  role_description: string | null;
  status: string;
  consent_given_at: string | null;
  transcript: unknown;
  recording_url: string | null;
  vapi_call_id: string | null;
  voice_provider: string;
  elevenlabs_conversation_id: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  summary_email_sent_at: string | null;
  device_type: string | null;
  ended_reason: string | null;
  end_cause: string | null;
  end_detail: unknown;
  backgrounded_at: string | null;
  screener_answers: unknown;
  time_check_asked_at: string | null;
  extension_granted: boolean | null;
  second_time_check_asked_at: string | null;
  open_floor_asked_at: string | null;
  tracking_id: string | null;
  redacted_transcript: unknown;
  redacted_at: string | null;
  mode: string;
  last_activity_at: string | null;
  idle_nudge_sent_at: string | null;
  switched_to_text_at: string | null;
  invitation_id: string | null;
  prompt_snapshot: unknown;
  anonymization_approved_at: string | null;
  anonymization_approved_by: string | null;
  anonymization_version: string | null;
  anonymization_withdrawn_at: string | null;
  public_participant_id: string | null;
}

export interface InterviewMessageRow {
  id: string;
  interview_id: string;
  seq: number;
  speaker: string;
  text: string;
  client_message_id: string | null;
  created_at: string;
}

export interface SummaryRow {
  id: string;
  interview_id: string;
  type: string;
  pain_points: unknown;
  notable_quotes: unknown;
  takeaways: unknown;
  liked: unknown;
  disliked: unknown;
  suggestions: unknown;
  created_at: string;
}

export interface StudyReportRow {
  id: string;
  study_id: string;
  version: number;
  type: string;
  themes: unknown;
  what_worked_well: unknown;
  what_could_be_improved: unknown;
  topics_for_future: unknown;
  other_insights: unknown;
  generated_at: string;
}
