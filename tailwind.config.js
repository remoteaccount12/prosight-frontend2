/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        ink: { 50:'#f8f8f6', 100:'#efeeea', 200:'#e2e0d9', 300:'#cac8be', 400:'#999791', 500:'#73726c', 600:'#54534f', 700:'#3d3d3a', 800:'#2c2c2a', 900:'#1c1c1b' },
        red:    { 50:'#FCEBEB', 100:'#F7C1C1', 600:'#A32D2D', 800:'#791F1F' },
        amber:  { 50:'#FAEEDA', 600:'#854F0B', 800:'#633806' },
        green:  { 50:'#EAF3DE', 600:'#3B6D11', 800:'#27500A' },
        blue:   { 50:'#E6F1FB', 600:'#0C447C', 800:'#042C53' },
      },
      fontFamily: {
        sans: ['"Inter"', '"Helvetica Neue"', 'Arial', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
    },
  },
  plugins: [],
}
