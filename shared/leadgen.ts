/** Shared constants for the Leadline lead generation machine.
 *  Label strings are exact per spec — do not alter. */

export const PIPELINE_STAGES = [
  { key: "new", label: "New" },
  { key: "researched", label: "Researched" },
  { key: "outreach_sent", label: "Outreach Sent" },
  { key: "follow_up", label: "Follow-Up" },
  { key: "meeting_booked", label: "Meeting Booked" },
  { key: "closed", label: "Closed" },
] as const;

export type StageKey = (typeof PIPELINE_STAGES)[number]["key"];

export const STAGE_LABELS: Record<StageKey, string> = Object.fromEntries(
  PIPELINE_STAGES.map(s => [s.key, s.label]),
) as Record<StageKey, string>;

export const SCORE_LABELS = {
  hot: "Hot",
  warm: "Warm",
  cold: "Cold",
} as const;

export type ScoreKey = keyof typeof SCORE_LABELS;

export const MEETING_STATUS_LABELS = {
  none: "—",
  requested: "Requested",
  confirmed: "Confirmed",
  completed: "Completed",
} as const;

export type MeetingStatusKey = keyof typeof MEETING_STATUS_LABELS;

export const OUTREACH_CHANNELS = [
  { key: "email", label: "Email" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "sms", label: "SMS" },
] as const;

export type ChannelKey = (typeof OUTREACH_CHANNELS)[number]["key"];

/** Follow-up sequence template — Day 1 (start), Day 3 (+2d), Day 7 (+6d) */
export const SEQUENCE_TEMPLATE = [
  { stepNumber: 1, dayLabel: "Day 1", dayOffset: 0 },
  { stepNumber: 2, dayLabel: "Day 3", dayOffset: 2 },
  { stepNumber: 3, dayLabel: "Day 7", dayOffset: 6 },
] as const;
