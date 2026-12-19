import appleUrl from '@/assets/nopin-apple.svg'
import inkUrl from '@/assets/nopin-ink.svg'
import noseUrl from '@/assets/nopin-nose.svg'

// Browser and addon failure fallback. AppKit uses the same three vector layers.
export function OrbFace({ className }: { className?: string }): React.JSX.Element {
  return (
    <span className={className} aria-hidden="true">
      <img className="window-orb-ink" src={inkUrl} alt="" draggable={false} />
      <img src={noseUrl} alt="" draggable={false} />
      <img src={appleUrl} alt="" draggable={false} />
    </span>
  )
}
