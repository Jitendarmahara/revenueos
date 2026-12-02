// Aircall API response types — mirror the real Aircall v1 API (the ISFY sandbox
// follows it exactly). These live only at the integration boundary; the rest of
// the app uses our own normalized shapes (see mapper.ts).

export interface AircallContact {
  id?: number;
  first_name?: string | null;
  last_name?: string | null;
  phone_numbers?: { value: string }[];
  emails?: { value: string }[];
}

export interface AircallUser {
  id: number;
  name?: string;
  email?: string;
}

export interface AircallNumber {
  id: number;
  name?: string;
  digits?: string;
}

export interface AircallCall {
  id: number;
  sid?: string;
  direction: "inbound" | "outbound" | string;
  status: string; // "done" | ...
  missed_call_reason?: string | null;
  started_at?: number | null; // unix seconds
  answered_at?: number | null;
  ended_at?: number | null;
  duration?: number;
  recording?: string | null; // null in sandbox (no audio)
  raw_digits?: string;
  contact?: AircallContact | null;
  number?: AircallNumber | null;
  user?: AircallUser | null; // the agent who handled it; null on missed
}

export interface AircallUtterance {
  start_time?: number;
  end_time?: number;
  text: string;
  participant_type: "internal" | "external" | string; // internal=closer, external=customer
  user_id?: number | null;
  phone_number?: string | null;
}

export interface AircallTranscription {
  id?: number;
  call_id?: number;
  call_created_at?: string;
  type?: string;
  content?: { language?: string; utterances?: AircallUtterance[] };
}

// call.ended webhook payload — we only rely on data.id.
export interface AircallCallEndedEvent {
  resource?: string;
  event?: string;
  timestamp?: number;
  token?: string;
  data?: ({ id?: number } & Partial<AircallCall>) | null;
}
