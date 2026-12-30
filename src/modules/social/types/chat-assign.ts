import type { AssignChannel } from '../config/chat-assign';

export interface ChatAssignSettings {
  /** New chats and leads go to someone in the team by themselves. */
  autoAssign: boolean;
  /** Members see only their own chats and leads. */
  ownOnly: boolean;
  membersSeeUnassigned: boolean;
  /** Also share out the chats that the linked CRM brings. */
  assignCrmChats: boolean;
  /** Who shares what no rule takes. */
  fallbackMemberIds: string[];
}

export interface ChatAssignRuleInput {
  name: string;
  active: boolean;
  /** Empty lists mean "any". */
  channels: AssignChannel[];
  countries: string[];
  productWords: string[];
  memberIds: string[];
}

export interface ChatAssignRuleItem extends ChatAssignRuleInput {
  id: string;
}

export interface ChatAssignMember {
  id: string;
  name: string;
  /** What this person may get on this client. Someone without both only gets the other kind. */
  chats: boolean;
  leads: boolean;
}

export interface ChatAssignOverview {
  clientId: string;
  clientName: string;
  settings: ChatAssignSettings;
  /** In the order in which they are tried. */
  rules: ChatAssignRuleItem[];
  members: ChatAssignMember[];
  /** The linked CRM brings this client's chats here. */
  crmBringsChats: boolean;
  /** This client's leads go to the linked CRM, which shares them out too. */
  crmGetsLeads: boolean;
  /** Recent open chats and leads that nobody has. */
  unassigned: number;
}

export interface ShareOutResult {
  shared: number;
  /** Still with nobody, for lack of someone who may get them or because there were too many. */
  left: number;
}
