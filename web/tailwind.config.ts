import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { display: ['"Baloo 2"', 'ui-rounded', 'system-ui', 'sans-serif'] },
    },
  },
  plugins: [],
} satisfies Config;
