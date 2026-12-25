/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // 矮屏（手机横屏 844×390、折叠屏外屏等）：只收紧刷题页的垂直间距。
      // 用 max-height 而不是 orientation，避免 1280×800 的桌面也被当成“横屏”。
      screens: {
        short: { raw: '(max-height: 520px)' },
        compact: { raw: '(max-height: 740px)' },
      },
      colors: {
        ink: {
          950: '#0E0F12',
          900: '#121316',
          850: '#17181D',
          800: '#1C1E26',
          700: '#262935',
          600: '#333746',
          500: '#4B5060',
          400: '#6E7385',
          300: '#9AA0B2',
          200: '#C7CBD6',
          100: '#E8EAF0',
        },
        gold: {
          DEFAULT: '#D4AF37',
          soft: '#E3C766',
          dim: '#8C7527',
        },
        correct: {
          bg: '#1B3B32',
          border: '#388E72',
          text: '#6EE7B7',
        },
        wrong: {
          bg: '#3F1D22',
          border: '#9B3B46',
          text: '#FDA4AF',
        },
      },
      fontFamily: {
        sans: [
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Noto Sans SC"',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'sans-serif',
        ],
        display: [
          '"Songti SC"',
          '"Noto Serif SC"',
          'Georgia',
          'serif',
        ],
      },
      boxShadow: {
        card: '0 18px 60px -24px rgba(0,0,0,0.75)',
        gold: '0 0 0 1px rgba(212,175,55,0.35), 0 10px 40px -16px rgba(212,175,55,0.25)',
        'gold-soft': '0 0 0 1px rgba(212,175,55,0.18), 0 10px 40px -16px rgba(212,175,55,0.12)',
      },
      backdropBlur: {
        xs: '2px',
      },
      keyframes: {
        'float-slow': {
          '0%, 100%': { transform: 'translate3d(0,0,0) scale(1)' },
          '50%': { transform: 'translate3d(0,-18px,0) scale(1.04)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-400px 0' },
          '100%': { backgroundPosition: '400px 0' },
        },
      },
      animation: {
        'float-slow': 'float-slow 14s ease-in-out infinite',
        shimmer: 'shimmer 1.8s linear infinite',
      },
    },
  },
  plugins: [],
}
