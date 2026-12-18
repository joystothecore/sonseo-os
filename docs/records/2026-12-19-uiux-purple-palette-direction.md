# UI color direction — TuxGuitar Purple Edition reuse (2026-12-19)
Owner requested reuse of the TuxGuitar palette and matching light mode; dark source values taken from [TuxGuitar Purple Edition v1.2 tokens.json](https://github.com/joystothecore/Tux-Guitar-Custom-Purple-Theme/blob/feat/purple-edition/design/tokens.json), blob 46e107a6c5f0b12661246ec53687633aadef8f54. Use the actual repo file rather than earlier recollections. Source dark colors preserved; Light is a NEW proposed derivation for approval, not previously used TuxGuitar colors. No Figma original or app code/production changes.

## Semantic palette candidate
| role | Dark (source) | Light (proposed) |
|---|---|---|
| canvas | #3B2F4E | #F2EDF7 |
| nav | #332844 | #E9E1F1 |
| header | #30263F | #E5DCEE |
| surface | #392D4C | #FCFAFE |
| sub | #352A46 | #EDE6F4 |
| selected | #58446D | #E6D6F6 |
| border | #655277 | #C8B9D8 |
| text | #EAE2EE | #3B2F4E |
| muted | #B9A7CC | #675579 |
| icon | #CBBBDD | #645176 |
| accent | #C586FF | #753FA5 |
| accentText | #30263F | #FFFFFF |
| active | #D5A6FF | #65358F |
- Dark roles map to main_background, sidebar_background, title_bar, sidebar_card_background, secondary_surface, selected_surface, border, primary_text, secondary_text, default_icon, accent, title_bar (on-accent text), active_note. Dark accent is not a readable white-label button; use dark existing title-bar color as on-accent.
- Original instrument pastel palette available for later categorical accents, not assigned to SONSEO OS categories yet: #CB8AA8 #CB8C91 #D4A18B #D8C18A #80B9AF #9CB68C #AB91CF #85AFCC.
- WCAG-style calculated sRGB contrast: text/surface dark 10.05, light 11.89; muted/surface 5.72, 6.42; muted/canvas 5.56, 5.78; text/selected 6.75, 8.99; on-accent/accent 5.58, 6.98; accent/surface 4.98, 6.72. Actual rendered UI, border/focus indicators, status colors, disabled states, font sizes and category hues require later separate check. Do not use decorative border as sole indicator of interactive control or state.
- Existing Dust Mist original preserved as historical version; proposed Purple palette supersedes its visual direction only after approval. No new costs. Next: compare both modes visually in wireframe and Figma draft, approve colors then implement in isolated UI branch.