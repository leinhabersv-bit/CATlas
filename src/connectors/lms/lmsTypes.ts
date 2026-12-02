import { RawAssignmentItem } from '../../adapters/normalizer.js';

export interface MoodleCalendarEvent {
  id: number;
  name: string;
  description?: string;
  format?: number;
  courseid?: number;
  categoryid?: number;
  groupid?: number;
  userid?: number;
  repeatid?: number;
  modulename?: string;
  instance?: number;
  eventtype: string; // e.g. "due"
  timestart: number; // Unix timestamp seconds
  timeduration?: number;
  visible?: number;
  sequence?: number;
  timemodified?: number;
}

export interface MoodleAssignItem {
  id: number;
  cmid?: number;
  course: number;
  name: string;
  duedate: number; // Unix timestamp seconds
  cutoffdate?: number;
  allowsubmissionsfromdate?: number;
  grade?: number;
  timemodified?: number;
  intro?: string;
}

export interface MoodleAssignCourse {
  id: number;
  fullname: string;
  shortname: string;
  timemodified?: number;
  assignments: MoodleAssignItem[];
}

export interface MoodleAssignResponse {
  courses: MoodleAssignCourse[];
  warnings?: Array<{ item?: string; itemid?: number; warningcode: string; message: string }>;
}

export interface LmsParserResult {
  success: boolean;
  assignments: RawAssignmentItem[];
  isPartial: boolean;
  warnings: string[];
}
