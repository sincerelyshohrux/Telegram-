/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eef7fe',
          100: '#d8ecfc',
          400: '#4fa9ec',
          500: '#3390ec',
          600: '#2b7fd4',
          700: '#2368ae',
        },
        bubble: {
          out: '#effdde',
          outdark: '#2b5278',
          in: '#ffffff',
          indark: '#182533',
        },
        night: {
          900: '#0e1621',
          800: '#17212b',
          700: '#202b36',
          600: '#2b3a4a',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
}
