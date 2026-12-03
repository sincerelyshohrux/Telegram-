/** Chatgram mark: a chat bubble in a blue circle (drawn inline so it always renders). */
export default function Logo({ size = 120 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="Chatgram" role="img">
      <defs>
        <linearGradient id="chatgram-logo" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4fa9ec" />
          <stop offset="1" stopColor="#2b7fd4" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="32" fill="url(#chatgram-logo)" />
      <path
        d="M32 16c-9.4 0-17 6.3-17 14.2 0 4.5 2.5 8.5 6.3 11.1L20 48l7.4-3.7c1.5.4 3 .6 4.6.6 9.4 0 17-6.3 17-14.2S41.4 16 32 16z"
        fill="#fff"
      />
      <circle cx="25" cy="30.5" r="2.4" fill="#2b7fd4" />
      <circle cx="32" cy="30.5" r="2.4" fill="#2b7fd4" />
      <circle cx="39" cy="30.5" r="2.4" fill="#2b7fd4" />
    </svg>
  )
}
