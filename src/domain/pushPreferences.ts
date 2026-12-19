// Device-local delivery preferences. Quiet hours are in India Standard Time.
export interface AcademicPushPreferences {
  exams:boolean; assignments:boolean; quizzes:boolean; changes:boolean; reconnect:boolean;
  quietEnabled:boolean; quietStart:number; quietEnd:number;
}
export const defaultPushPreferences:AcademicPushPreferences={
  exams:true,assignments:true,quizzes:true,changes:true,reconnect:true,
  quietEnabled:false,quietStart:23,quietEnd:7,
};
export function validPushPreferences(value:unknown):value is AcademicPushPreferences {
  if(!value||typeof value!=='object')return false;
  const p=value as Partial<AcademicPushPreferences>;
  return ['exams','assignments','quizzes','changes','reconnect','quietEnabled'].every(k=>typeof p[k as keyof AcademicPushPreferences]==='boolean') &&
    Number.isInteger(p.quietStart)&&p.quietStart!>=0&&p.quietStart!<24&&Number.isInteger(p.quietEnd)&&p.quietEnd!>=0&&p.quietEnd!<24&&p.quietStart!==p.quietEnd;
}
export function readPushPreferences(value:unknown):AcademicPushPreferences {
  return validPushPreferences(value)?{...value}:{...defaultPushPreferences};
}
export function quietUntil(p:AcademicPushPreferences,now:number):number|undefined {
  if(!p.quietEnabled)return;
  const hour=3600000,day=24*hour,offset=330*60000;
  const local=now+offset, midnight=Math.floor(local/day)*day;
  const start=midnight+p.quietStart*hour,end=midnight+p.quietEnd*hour;
  if(start<end)return local>=start&&local<end?end-offset:undefined;
  return local>=start?end+day-offset:local<end?end-offset:undefined;
}
