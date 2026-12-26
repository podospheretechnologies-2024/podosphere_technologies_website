/** Client approval switch of one client, with what it means for the posts of today. */
export interface ClientApprovalSettings {
  /** When it was turned on, or null when it is off. */
  since: string | null;
  /** Scheduled posts that go out as planned, without asking the client. */
  scheduled: number;
  /** Posts waiting for the client now. */
  waiting: number;
  /** Logins that can answer. */
  activeLogins: number;
}

/** Per-client switches for what the weekly plan does by itself. */
export interface ClientAutopilot {
  /** AI drafts next week's posts every Friday. */
  weeklyPlanEnabled: boolean;
  /** The plan goes to the client without the agency's own review. */
  autoSendToClient: boolean;
  /** AI makes an image for plan posts whose channel needs one. */
  autoPlanImages: boolean;
}
