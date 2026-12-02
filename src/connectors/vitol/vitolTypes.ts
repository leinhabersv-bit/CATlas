import { RawQuizItem } from '../../adapters/normalizer.js';

export interface VitolRawQuiz {
  courseCode: string;
  courseName?: string;
  quizTitle: string;
  openDate?: string;
  dueDate?: string;
  timeLimit?: string;
  isAttempted?: boolean;
}

export interface VitolParserResult {
  success: boolean;
  quizzes: RawQuizItem[];
  isPartial: boolean;
  warnings: string[];
}
