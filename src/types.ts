export type Status = 'REGISTRATION_OPEN' | 'DRAW_FAILED' | 'DRAWN' | 'COMPLETED' | 'CANCELLED';

export interface EventSettings {
  name: string;
  description: string;
  location: string;
  joinAt: number;
  withdrawAt: number;
  giftAt: number;
  timeZone: string;
  budget: number | null;
  currency: string;
}
export interface Summary extends EventSettings {
  id: string;
  status: Status;
  participantCount: number;
  isOrganizer: boolean;
}
export type RequestStatus = 'pending' | 'resolution' | 'approved' | 'rejected';
export interface Withdrawal {
  id: string;
  name: string;
  reason: string;
  status: RequestStatus;
}
export interface Group extends Summary {
  isParticipant: boolean;
  accepting: boolean;
  canReveal: boolean;
  canLeave: boolean;
  canEditWishlist: boolean;
  needsApproval: boolean;
  request: RequestStatus | null;
  roster: { id: string; name: string }[];
  invite?: string | null;
  failure?: string;
  exclusions?: [string, string][];
  requests?: Withdrawal[];
  revision?: number;
}
export type Preview = Pick<EventSettings, 'name' | 'joinAt' | 'giftAt' | 'timeZone' | 'budget' | 'currency'>;
export interface Wishlist {
  ideas: { label: string; link: string }[];
  interests: string;
  favorites: string;
  preferences: string;
  avoid: string;
}
export interface Reveal {
  group: Summary;
  recipient: { name: string; wishlist: Wishlist };
  version: number;
}
export type Preferences = { updates: boolean; withdrawals: boolean; reminders: boolean };
export interface Profile { name: string; prefs: Preferences }
export interface Notice {
  id: string;
  groupId: string;
  groupName: string;
  read: boolean;
  createdAt: number;
  title: string;
  message: string;
  type: string;
  path: string;
}
export interface Inbox { unread: number; items: Notice[] }
