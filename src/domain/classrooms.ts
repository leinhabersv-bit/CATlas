export type ClassroomRole = 'cr' | 'moderator' | 'member';
export type PlannerKind = 'reminder' | 'deadline' | 'project' | 'event';

export interface PlannerEventInput {
  title: string;
  date: string;
  time?: string;
  kind: PlannerKind;
  notes?: string;
  submissionLink?: string;
}

export interface PersonalEvent extends PlannerEventInput {
  id: string;
  revision?: number;
}

export interface RoomDeadline extends PersonalEvent {
  roomId: string;
  courseCode: string;
  postedBy: string;
  isApproved: boolean;
  isCompleted?: boolean;
  rescheduledAt?: string;
}

export interface ClassroomMember {
  id: string;
  name: string;
  role: ClassroomRole;
}

export interface ClassRoom {
  id: string;
  name: string;
  courseCode: string;
  memberCount: number;
  userRole: ClassroomRole;
  inviteToken: string;
  members: ClassroomMember[];
  deadlines: RoomDeadline[];
  moderationQueue: RoomDeadline[];
}

export interface ClassroomSnapshot {
  rooms: ClassRoom[];
  personalEvents: PersonalEvent[];
}

export type ClassroomAction =
  | { type: 'create'; name: string; courseCode: string }
  | { type: 'join'; token: string }
  | { type: 'delete'; roomId: string; name: string }
  | { type: 'role'; roomId: string; memberId: string; role: 'moderator' | 'member' }
  | { type: 'add'; roomId: string; event: PlannerEventInput }
  | { type: 'edit'; roomId: string; eventId: string; revision: number; event: PlannerEventInput }
  | { type: 'approve' | 'remove'; roomId: string; eventId: string }
  | { type: 'complete'; roomId: string; eventId: string; completed: boolean }
  | { type: 'personal-add'; event: PlannerEventInput }
  | { type: 'personal-edit'; eventId: string; revision: number; event: PlannerEventInput }
  | { type: 'personal-remove'; eventId: string };
