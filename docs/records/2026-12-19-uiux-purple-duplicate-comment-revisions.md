# Purple Edition — isolated duplicate comment revisions

Date: 2026-12-19 (KST)
Status: design draft / local font recovery and user approval pending. P3 design-only work.

## Scope and preservation
- User requested comment-based revisions in the duplicated Figma file, not the original. Added five draft review boards to the duplicate's Purple Edition page; original Figma file, prior Today review and Stage 1 page retained. No product code, DB, credentials, permission changes or production deployment.
- Saved draft version: 2434463609930611181. This is a review checkpoint, not design approval.
- Main untouched; this record is appended only on the existing design branch.

## Revisions and verification
| Board | Node | Text nodes / Purple-style bindings |
| --- | --- | --- |
| Today draft | 2002:842 | 112/112 |
| Week draft | 2007:964 | 168/168 |
| Month draft | 2007:1459 | 214/214 |
| Design Overview draft | 2007:2064 | 44/44 |
| Reusable Components draft | 2007:2148 | 10/10 |
| Total | | 548/548 |

The counts include hidden inherited layers. All six phone layouts have 364×844 inner app frames. Today has a larger 44px schedule-add action, compact weather and motivation areas, and a 332×246 clipped vertical 24-hour timeline with 25 hourly labels per mode (00:00–24:00). Default static screenshot starts at midnight; actual scroll gestures and runtime calendar integration are untested. Week and Month have their own calendar/agenda layouts and hide inherited daily timeline layers. Existing semantic Purple palette retained, overview has 13 light/dark pairs, reusable board shows three existing component masters and example calendar colors. Calendar, weather and motivation contents are illustrative, not live data. Newly drawn add button has not been promoted to a shared master. Five boards inspected using Figma screenshots, with pixel-font and device/prototype visual QA still pending.

## Distinct font issue in duplicate
- Prior read-only original audit recorded correct custom font properties but inconsistent actual rendering. Antigravity reported local fonts present and suspected stale derived glyph data in the remote-created nodes; the precise cache mechanism has not been independently reproduced in local Figma.
- Independently observed duplicate's 24 Purple text styles still define Noto Sans KR, unlike original's user-assigned custom fonts. Simply recomputing layout in the duplicate will not restore the intended typography.
- Standardized 24 existing style names (including duplicate 05 navigation group to 08 Navigation), preserving their bindings and definitions otherwise. Attempt to load Cafe24 custom font remotely failed; attempt to set unloaded font refused. No fallback substitution, rasterization or outlining. All 548 draft text nodes still report missing fonts in the remote runtime. Actual glyph rendering: FAIL / pending local recovery.
- Restore style definitions in a font-capable Figma Desktop session using the exact original names and font families below, retaining current sizes and style IDs:
  - 카페24 프로업 / Regular (13): 01 Brand/Wordmark; 02 Heading/{Page Title, Focus Title, Section Title, Event Title}; 03 Numeric/{Date Label, Weather Value}; 04 Body/{Next Event, Task Label, Shortcut Title}; 05 Controls/Mode Label; 08 Navigation/{Tab Active, Tab Default}.
  - PF Stardust S / Regular (3): 03 Numeric/Current Range; 05 Controls/Segment Default; 07 Canvas/Review Label.
  - PF Stardust S ExtraBold / Regular (8): 03 Numeric/{Timeline Time, Event Range}; 05 Controls/{Button Label, Segment Active, Inline Action}; 06 Caption/{Status Label, Supporting Text, Weather Condition}.
  - All names have Purple/ prefix. First confirm font availability and test representative wordmark; only then reapply/recompute layouts across relevant text and compare actual glyph shapes, line breaks, clipping, component overrides and 6 mobile screens. Do not count binding alone as visual success.
- Original comments remain unchanged/unresolved by this operation. No blanket comment-resolution or approval claimed. No paid work or new subscriptions.

## Next
Local exact-font restoration in duplicate, representative re-render check, all-screen visual inspection, then user design review. No main merge or deployment without separate authorization. No further product features introduced.
