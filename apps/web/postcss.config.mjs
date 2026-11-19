// Tailwind first (generates the utilities), then the px→rem density plugin (see postcss-px-to-rem.cjs).
const config = {
  plugins: {
    '@tailwindcss/postcss': {},
    './postcss-px-to-rem.cjs': {},
  },
};

export default config;
