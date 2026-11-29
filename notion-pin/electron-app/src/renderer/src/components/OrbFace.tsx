import appleUrl from '@/assets/nopin-apple.svg'

/**
 * The collapsed Nopin face: the original artwork (162×165 canvas) with its solid strokes,
 * the black linework softened to INK_OPACITY so it sits more lightly on the glass. The nose
 * and the apple keep their full colour; the apple sits outside the glass, breaking the
 * outline.
 */
const INK_OPACITY = 0.7

export function OrbFace({ className }: { className?: string }): React.JSX.Element {
  return (
    <span className={className} aria-hidden="true">
      <svg
        className="window-orb-face"
        viewBox="0 0 162 165"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <g opacity={INK_OPACITY}>
          {/* Head ring: same 8-unit stroke as the original */}
          <circle cx="88.7373" cy="91.8076" r="68.455" strokeWidth="8" stroke="#0A0A0A" />
          <path
            d="M56.5793 55.0664C55.707 52.8931 57.304 50.2066 60.1463 49.0658C62.9886 47.925 65.9998 48.762 66.872 50.9353C67.7443 53.1086 66.1473 55.7951 63.3051 56.9359C60.4628 58.0767 57.4516 57.2397 56.5793 55.0664Z"
            fill="#000"
          />
          <path
            d="M98.4686 46.8186C97.6576 44.6217 99.3293 41.981 102.202 40.9204C105.076 39.8597 108.062 40.7808 108.873 42.9777C109.684 45.1746 108.012 47.8153 105.139 48.8759C102.266 49.9366 99.2796 49.0155 98.4686 46.8186Z"
            fill="#000"
          />
          <path
            d="M46.1196 59.3981C48.3383 54.6793 51.8584 51.1915 56.6799 48.9349C61.5013 46.6782 66.4345 46.2095 71.4793 47.5286"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
            stroke="#000"
          />
          <path
            d="M90.3396 50.6162C92.0287 45.7633 95.0297 42.3274 99.3428 40.3087C103.656 38.29 108.217 38.1865 113.025 39.9983"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
            stroke="#000"
          />
          <path
            d="M78.9998 107.553C86.8367 111.569 94.1549 112.098 100.955 109.141C107.754 106.184 112.358 100.471 114.765 91.9999"
            strokeWidth="8"
            strokeLinecap="round"
            strokeLinejoin="round"
            stroke="#000"
          />
        </g>
        <path
          d="M79.5825 58.7637C81.0934 57.1527 83.6244 57.0715 85.2358 58.582C93.3271 66.1676 97.2402 70.5498 100.628 77.1797C101.702 79.2806 102.18 81.5816 101.683 83.8145C101.172 86.1103 99.7159 87.9042 97.7749 88.9551C94.0255 90.9849 89.2128 90.0501 85.2241 87.2891C83.4078 86.0317 82.9542 83.54 84.2114 81.7236C85.4688 79.9075 87.9606 79.4539 89.7769 80.7109C92.0432 82.2798 93.4875 82.076 93.8765 81.9521C93.8667 81.7752 93.804 81.4066 93.5044 80.8203C90.7602 75.4506 87.6723 71.8328 79.7642 64.4189C78.1526 62.908 78.0716 60.3753 79.5825 58.7637Z"
          fill="#FF7B1A"
        />
      </svg>
      <img className="window-orb-apple" src={appleUrl} alt="" draggable={false} />
    </span>
  )
}
