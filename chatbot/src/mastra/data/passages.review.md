# Corpus review: passages.ts

Made on 2026-10-28 from the Thai Siam Rath text on SuttaCentral (downloaded 2026-10-27).
The text is not in this repo, because we found no licence for it. `pnpm run fetch-passages` downloads it and
rebuilds `passages.ts`, cut and checked as described here (see `scripts/1-setup/fetch-passages.ts`).

## Result

45 passages (limit: 30–45, max 50). SN 56.11 = p01–p20, SN 22.59 = p21–p38, SN 35.28 = p39–p45.
Longest passage: 587 characters (p18). Shortest: 90 characters (p40).

## How the text was made

- Took `translation.text`, dropped everything up to `</header>`, stripped tags, unescaped entities, collapsed whitespace.
- Paragraphs were joined with one space.
- Removed the trailer lines: "จบ สูตรที่ …", "Siam Rath translation.", "Prepared for SuttaCentral by Bhikkhu Sujato." These are not sutta body.
- Checked by script: joining all passages of a sutta with one space gives exactly the normalized body. No gaps, no overlaps, no edits.

## Choices

1. **Four noble truths (SN 56.11, p05–p08):** one passage per truth. Then one passage per "insight" paragraph (p09–p12), because each says what to do with that truth (know, abandon, realise, develop).
2. **p10 merges two source paragraphs.** In this Thai edition, the paragraph about ทุกขสมุทยอริยสัจ (should be abandoned) appears twice with identical text. Two identical passages would give duplicate search results, so they are one passage. The text is still verbatim, so it contains the repeated sentence. This looks like an edition quirk. I did not fix it.
3. **Five aggregates (SN 22.59):** one passage per aggregate in each of the three repeated blocks (not self: p22–p26; "should be seen as not mine": p31–p35). Each is short (140–350 characters), so no grouping was needed. The Q&A dialogue is grouped into four short passages (p27–p30): rūpa first, then the other four together, because the source repeats the same questions for them.
4. **Six senses (SN 35.28):** this Thai text writes out only the eye and the mind, then "ฯลฯ" for the rest. So there are two passages (p41 eye, p42 mind). The "ฯลฯ" stays at the end of p41.
5. **Opening and ending:** each sutta has a setting passage (p01, p21, p39). The endings are kept (Kondañña p16 and p20, five monks p38, 1,000 monks p45).
6. **Long heavens chain (p17–p18):** split into the earth devas' announcement and the message passing up the heavens. The "..." in the source stays.

## Known limits

- Thai has no full stop between most sentences. Some cuts fall at a clause boundary where the source continues without a break (for example before "ก็ทุกขสมุทยอริยสัจนี้แล" in p05/p06, and before "ก็เมื่อใด ญาณทัสสนะ" in p13/p14). They are always at the start of a new statement, never in the middle of a clause.
- Some passages are longer than 4 sentences when counted by meaning (p04, p10, p18). The source has long run-on sentences there.
- Titles are our own words. They use only what the passage says. A few keep Pali terms from the passage text (for example "อริยสาวก", "ญาณทัสสนะ").
- The English files (b_*.json) were not used to build the text. They were only a reference.

## Recheck on 2026-10-28

- Every passage is an exact substring of the Thai source, and each sutta's passages, joined in order, equal its whole body (checked with a script). Only the end marker and SuttaCentral's credit line are left out.
- "ฯลฯ" (16 times) is the canon's own short form for repeated text. The Pali root and Sujato's English skip the same parts. Two other Thai editions (ฉบับหลวง and MCU on 84000.org) also use "ฯลฯ". So there is no fuller Thai text to use.
- Changed: the titles of p41, p42 and p43 now name the senses that "ฯลฯ" stands for (หู จมูก ลิ้น กาย). The Thai text itself is unchanged.
