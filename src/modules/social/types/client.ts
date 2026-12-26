/** Per-client switches for what the weekly plan does by itself. */
export interface ClientAutopilot {
  /** AI drafts next week's posts every Friday. */
  weeklyPlanEnabled: boolean;
  /** The plan goes to the client without the agency's own review. */
  autoSendToClient: boolean;
  /** AI makes an image for plan posts whose channel needs one. */
  autoPlanImages: boolean;
}
