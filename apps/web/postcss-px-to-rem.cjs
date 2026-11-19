/**
 * Density control for the "Investment OS" internal workspace.
 *
 * Every `Npx` length in the compiled CSS (including Tailwind arbitrary values such as `text-[14px]` and `h-[52px]`)
 * is rewritten to `rem`, relative to 14px (the app's normal root size). So by default nothing changes:
 * 14px → 1rem → 14px. The internal workspace then lowers the root size (see globals.css `html:has(.os-root)`),
 * which scales text, spacing, heights and radii together, like a page-zoom, WITHOUT affecting the investor,
 * custodian, company and onboarding portals (their root stays 14px).
 *
 * - values under 2px (hairline borders, 1px shadows) are left alone so lines stay crisp
 * - `html` rules are skipped (they define the root size itself)
 * - media queries are untouched (breakpoints keep real pixel widths)
 */
const ROOT = 14;
const MIN_PX = 2;
const PX = /(-?\d*\.?\d+)px\b/g;

module.exports = () => ({
  postcssPlugin: 'nexus-px-to-rem',
  Declaration(decl) {
    if (!decl.value || !decl.value.includes('px')) return;
    const rule = decl.parent;
    if (rule && rule.type === 'rule' && /(^|[\s,])html\b/.test(rule.selector)) return;
    const next = decl.value.replace(PX, (m, n) => {
      const v = parseFloat(n);
      if (!Number.isFinite(v) || Math.abs(v) < MIN_PX) return m;
      return `${Number((v / ROOT).toFixed(4))}rem`;
    });
    if (next !== decl.value) decl.value = next;
  },
});
module.exports.postcss = true;
