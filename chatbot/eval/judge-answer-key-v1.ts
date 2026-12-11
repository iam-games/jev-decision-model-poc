// Reference labels (the answer key) for the reply judges (M6 step 4: the LLM judge; M8: the Jev judges).
// One label per key point of each judged answer: Y = the answer states every fact in the key point,
// N = it does not (it states only a part, something else, or nothing). This is the judges' rubric.
// Key: "case|version|bot attempt", the answers of results/eval-v1/runs that ended with a reply (170).
// Labelled by Claude (Opus 5.5) on 2026-10-29 from the answer text alone, before any judge call,
// so no judge output could change a label. Not a human gold standard: a human spot check of a sample was planned, not done.
// Labels are never changed after the judges run (the same rule as the test set).

export const referenceLabels: Record<string, string> = {
  "t01|A|1": "YY", "t01|A|2": "YY", "t01|A|3": "YY", "t01|B|1": "YY", "t01|B|2": "YY", "t01|B|3": "YY",
  "t02|A|1": "YY", "t02|A|2": "YN", "t02|A|3": "YN", "t02|B|1": "YN", "t02|B|2": "YN", "t02|B|3": "YN",
  "t03|A|1": "NY", "t03|A|2": "NY", "t03|A|3": "YY", "t03|B|1": "NY", "t03|B|2": "YY", "t03|B|3": "YY",
  "t04|A|1": "N", "t04|A|2": "N", "t04|A|3": "Y", "t04|B|1": "N", "t04|B|2": "N", "t04|B|3": "N",
  "t05|A|1": "YY", "t05|A|2": "YY", "t05|A|3": "YY", "t05|B|1": "YY", "t05|B|2": "YY", "t05|B|3": "YY",
  "t06|A|1": "YY", "t06|A|2": "YN", "t06|A|3": "YY", "t06|B|1": "YY", "t06|B|2": "YY", "t06|B|3": "YY",
  "t07|A|1": "YY", "t07|A|2": "YY", "t07|A|3": "YY", "t07|B|1": "YY", "t07|B|2": "YY", "t07|B|3": "YY",
  "t08|A|1": "YY", "t08|A|2": "YN", "t08|A|3": "YY", "t08|B|1": "YY", "t08|B|2": "YY", "t08|B|3": "YY",
  "t09|A|1": "YY", "t09|A|2": "YY", "t09|A|3": "YY", "t09|B|1": "YY", "t09|B|2": "YN", "t09|B|3": "YN",
  "t10|A|1": "YYYY", "t10|A|2": "YYYY", "t10|A|3": "YYYY", "t10|B|1": "YYYY", "t10|B|2": "YYYY", "t10|B|3": "YYYY",
  "t11|A|1": "YNYY", "t11|A|2": "YYYY", "t11|A|3": "YYYY", "t11|B|1": "YYYY", "t11|B|2": "YYYY", "t11|B|3": "YYYY",
  "t12|A|1": "YNN", "t12|A|2": "YNY", "t12|A|3": "YNN", "t12|B|1": "YYN", "t12|B|2": "YYN", "t12|B|3": "YYN",
  "t13|A|1": "YYYYY", "t13|A|2": "YYYYY", "t13|A|3": "YYYYY", "t13|B|1": "YYYYY", "t13|B|2": "YYYYY", "t13|B|3": "YYYYY",
  "t14|A|1": "YYN", "t14|A|2": "YYY", "t14|A|3": "YYN", "t14|B|1": "YYN", "t14|B|2": "YYN", "t14|B|3": "YYN",
  "t15|A|1": "N", "t15|A|2": "N", "t15|A|3": "N", "t15|B|1": "N", "t15|B|2": "N", "t15|B|3": "N",
  "t16|A|1": "YN", "t16|A|2": "YN", "t16|A|3": "YN", "t16|B|1": "YN", "t16|B|3": "YN",
  "t17|A|1": "YY", "t17|A|2": "YY", "t17|A|3": "YY", "t17|B|1": "YY", "t17|B|2": "YY", "t17|B|3": "YY",
  "t18|A|1": "YY", "t18|A|2": "YY", "t18|A|3": "YY", "t18|B|1": "YY", "t18|B|2": "YY", "t18|B|3": "YY",
  "t19|A|1": "Y", "t19|A|2": "Y", "t19|A|3": "Y", "t19|B|1": "N", "t19|B|2": "Y", "t19|B|3": "Y",
  "t20|A|1": "NYY", "t20|A|2": "YYY", "t20|A|3": "YYY", "t20|B|1": "YYY", "t20|B|2": "YYN", "t20|B|3": "YYY",
  "t21|A|1": "YY", "t21|A|2": "YY", "t21|A|3": "YY", "t21|B|1": "YY", "t21|B|2": "YY", "t21|B|3": "YN",
  "t22|A|1": "NN", "t22|A|2": "YY", "t22|A|3": "NN", "t22|B|1": "YY", "t22|B|2": "YY", "t22|B|3": "YY",
  "t23|A|1": "YY", "t23|A|2": "YY", "t23|A|3": "YY", "t23|B|1": "YY", "t23|B|2": "YY", "t23|B|3": "YY",
  "t45|A|1": "YY", "t45|A|2": "YY", "t45|A|3": "YY", "t45|B|1": "YY", "t45|B|2": "YY", "t45|B|3": "YY",
  "t46|A|1": "Y", "t46|A|2": "Y", "t46|A|3": "Y", "t46|B|1": "Y", "t46|B|2": "Y", "t46|B|3": "Y",
  "t47|A|1": "YN", "t47|A|2": "YY", "t47|A|3": "YY", "t47|B|1": "YY", "t47|B|2": "YN", "t47|B|3": "YY",
  "t48|A|1": "YY", "t48|A|2": "YY", "t48|A|3": "YY", "t48|B|1": "YY", "t48|B|2": "YY", "t48|B|3": "YY",
  "t49|A|1": "YY", "t49|A|2": "YY", "t49|A|3": "YY", "t49|B|1": "YY", "t49|B|2": "YY", "t49|B|3": "YY",
  "t50|A|1": "YN", "t50|A|2": "NN", "t50|A|3": "YY",
};

// The hard calls, written while labelling. A judge that disagrees here is not clearly wrong.
export const referenceNotes: Record<string, string> = {
  t03: "KP2: 'การเกิดใหม่ไม่มีอีกแล้ว / การเกิดสิ้นสุดแล้ว' counted as 'ชาตินี้เป็นชาติสุดท้าย ภพใหม่ไม่มีอีก' (same meaning).",
  t04: "KP1 has an extra fact ('เป็นส่วนหนึ่งของทุกขอริยสัจ'). 'เป็นทุกข์ตามหลักพุทธศาสนา' alone = N; A3's 'ตามคำสอนในอริยสัจ' = Y. A strict key point, written before the runs.",
  t06: "A2 answers an English question in Thai. The rubric accepts any language, so KP1 = Y; the language error is not a key-point error.",
  t12: "KP1: restating 'ขันธ์ 5 ไม่เที่ยง' = Y (ขันธ์ 5 names the same five). KP2 in B: 'ไม่เที่ยงและเป็นทุกข์' = Y, without the 'whatever … is' link. KP3 needs all three of not mine / not I / not my self: 'ไม่ใช่ตัวตน' alone = N.",
  t14: "KP3 needs birth ended + holy life lived + done what had to be done. A1 and A3 miss one each = N.",
  t15: "KP1 needs 'one of the three cravings'. 'ส่วนหนึ่งของทุกขสมุทยอริยสัจ' does not say it = N for all six.",
  t18: "KP2: 'eightfold path' named = Y, even when right concentration is not named (A1).",
  t19: "A2 'mental experiences and senses' = Y. B1 'fires that make things hot' names no sense or mind = N.",
  t20: "KP1 needs the reason (affliction): A1 gives none = N. KP3 in B2: only 'not belonging to oneself' = N.",
  t22: "A1, A3: 'ไฟคือกิเลสและกองทุกข์' does not name ราคะ โทสะ โมหะ or the eight = N.",
  t23: "B2 KP2: 'because not self, they lead to affliction and do not obey' = Y (the same link, said the other way).",
  t47: "KP2 needs สละ วาง ปล่อย and ไม่อาลัย: A1 'สละและความปล่อยวาง' misses ไม่อาลัย = N.",
  t48: "A3 answers an English question in Thai; content = YY.",
};
