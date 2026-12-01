import { RawExamItem } from '../../adapters/normalizer.js';

export interface VtopParsedExamRow extends RawExamItem {
  slNo?: string;
  examSession?: string; // 'FN' | 'AN'
  rawVenue?: string;
  rawSeat?: string;
}

export interface VtopParserResult {
  success: boolean;
  exams: VtopParsedExamRow[];
  isPartial: boolean;
  semesterTitle?: string;
  examinationType?: 'cat' | 'fat' | 'lab';
  warnings: string[];
}
