/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // Цвета — токены --c26-* из src/theme.css; здесь только шрифт панели ?perf.
      fontFamily: {
        mono: 'var(--font-mono)',
      },
    },
  },
  plugins: [],
}
