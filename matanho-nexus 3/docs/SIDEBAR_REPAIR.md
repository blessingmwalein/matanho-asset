# Sidebar repair — 12 November 2026

Removed the preview banner markup instead of repositioning it. Fixed the brand and footer sizes; contained scrolling in the navigation; overrode legacy absolute collapse-button positioning. Collapsed desktop rail now shows icons, small disclosure chevrons and one workspace-mode icon, with full labels available on hover/focus. Long section/workspace labels are hidden, not reduced into wrapped text. Expanded mobile navigation retains full labels.

This fixes the legacy overflow:visible rule, shrinkable brand area, retained collapsed section text and inconsistent mobile breakpoint in the previous patch. Browser visual verification is still outstanding in this environment.
