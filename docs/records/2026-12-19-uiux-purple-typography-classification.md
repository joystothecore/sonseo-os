# Purple Edition — typography classification (2026-12-19)

Owner asked to classify typography comprehensively before manually changing fonts remotely. New local text style family `Purple / ...` in existing draft Figma page only; Stage1 styles unchanged. 24 semantic roles created; 53 source text nodes and master component labels bound. Verification: all 85 text nodes in draft page including instances styled, Light 37/37, Dark 37/37, none unclassified. Existing Noto Sans KR font, weight, size, letter spacing and line height preserved; owner can change shared text styles once for both themes. No production changes or deploy.

| Style | Size | Current weight |
|---|---:|---|
| Purple / 05 Navigation/Tab Active | 11px | Bold |
| Purple / 05 Navigation/Tab Default | 11px | Medium |
| Purple / 03 Numeric/Timeline Time | 13px | Medium |
| Purple / 02 Heading/Event Title | 14px | Bold |
| Purple / 03 Numeric/Event Range | 11px | Regular |
| Purple / 04 Body/Task Label | 13px | Medium |
| Purple / 07 Canvas/Review Label | 13px | Bold |
| Purple / 01 Brand/Wordmark | 16px | Bold |
| Purple / 05 Controls/Mode Label | 13px | Medium |
| Purple / 03 Numeric/Date Label | 12px | Medium |
| Purple / 02 Heading/Page Title | 25px | Bold |
| Purple / 03 Numeric/Weather Value | 16px | Bold |
| Purple / 06 Caption/Weather Condition | 11px | Regular |
| Purple / 06 Caption/Status Label | 12px | Bold |
| Purple / 03 Numeric/Current Range | 12px | Medium |
| Purple / 02 Heading/Focus Title | 20px | Bold |
| Purple / 04 Body/Next Event | 12px | Medium |
| Purple / 05 Controls/Button Label | 13px | Medium |
| Purple / 02 Heading/Section Title | 18px | Bold |
| Purple / 05 Controls/Segment Active | 13px | Bold |
| Purple / 05 Controls/Segment Default | 13px | Medium |
| Purple / 05 Controls/Inline Action | 12px | Medium |
| Purple / 04 Body/Shortcut Title | 13px | Bold |
| Purple / 06 Caption/Supporting Text | 12px | Medium |

Recommended manual font mapping: Brand/Wordmark → Cafe24 ProUp Regular; Page/Section heading and Numeric roles → PF Stardust S / ExtraBold selectively; Event/Focus titles and Body/Controls/Navigation/Caption → readable Korean UI font (Pretendard or Noto Sans KR). Avoid applying pixel font indiscriminately to 11–13px body and controls. Review label is canvas annotation, not app. User may choose differently. Actual custom font changes and final text width/overflow recheck pending. Figma review: https://www.figma.com/design/zlakvo5KeHvgfhNSWlUY7z?node-id=114-752
